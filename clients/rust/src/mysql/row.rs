use std::io::{Cursor, Write};

use base64::{Engine, engine::general_purpose::STANDARD};
use mysql_async::{Column, Row, Value, consts::ColumnType::*};
use serde::Serialize;
use serde_json::{Value as Json, json};

use crate::ReadError;

const JS_SAFE: u64 = (1 << 53) - 1;

pub(super) enum Kind {
    Null,
    Number,
    Decimal,
    Text,
    Binary,
    Date,
    Time(u8),
    DateTime { scale: u8, utc: bool },
}

pub(super) fn kinds(columns: &[Column]) -> Result<Vec<Kind>, ReadError> {
    columns
        .iter()
        .enumerate()
        .map(|(index, col)| {
            let ty = col.column_type();
            Ok(match ty {
                MYSQL_TYPE_NULL => Kind::Null,
                MYSQL_TYPE_TINY | MYSQL_TYPE_SHORT | MYSQL_TYPE_LONG | MYSQL_TYPE_INT24
                | MYSQL_TYPE_LONGLONG | MYSQL_TYPE_YEAR | MYSQL_TYPE_FLOAT | MYSQL_TYPE_DOUBLE => {
                    Kind::Number
                }
                MYSQL_TYPE_DECIMAL | MYSQL_TYPE_NEWDECIMAL => Kind::Decimal,
                MYSQL_TYPE_VARCHAR
                | MYSQL_TYPE_VAR_STRING
                | MYSQL_TYPE_STRING
                | MYSQL_TYPE_TINY_BLOB
                | MYSQL_TYPE_MEDIUM_BLOB
                | MYSQL_TYPE_BLOB
                | MYSQL_TYPE_LONG_BLOB => {
                    if col.character_set() == 63 {
                        Kind::Binary
                    } else {
                        Kind::Text
                    }
                }
                MYSQL_TYPE_DATE => Kind::Date,
                MYSQL_TYPE_TIME => Kind::Time(col.decimals()),
                MYSQL_TYPE_DATETIME | MYSQL_TYPE_TIMESTAMP => Kind::DateTime {
                    scale: col.decimals(),
                    utc: ty == MYSQL_TYPE_TIMESTAMP,
                },
                _ => {
                    return Err(ReadError::UnsupportedMySqlType {
                        column: index + 1,
                        type_id: ty as u8,
                    });
                }
            })
        })
        .collect()
}

fn fraction(micros: u32, scale: u8) -> String {
    let scale = usize::from(scale.min(6));
    if scale == 0 {
        return String::new();
    }
    let digits = format!("{micros:06}");
    format!(".{}", &digits[..scale])
}

fn number(value: f64) -> Result<Json, ReadError> {
    serde_json::Number::from_f64(value)
        .map(Json::Number)
        .ok_or(ReadError::Invalid("MySQL returned a non-finite number."))
}

fn cell(value: Value, kind: &Kind) -> Result<Json, ReadError> {
    Ok(match (kind, value) {
        (_, Value::NULL) => Json::Null,
        (Kind::Number, Value::Int(n)) if n.unsigned_abs() <= JS_SAFE => n.into(),
        (Kind::Number, Value::UInt(n)) if n <= JS_SAFE => n.into(),
        (Kind::Number, Value::Int(n)) => n.to_string().into(),
        (Kind::Number, Value::UInt(n)) => n.to_string().into(),
        (Kind::Number, Value::Float(n)) => number(f64::from(n))?,
        (Kind::Number, Value::Double(n)) => number(n)?,
        (Kind::Decimal | Kind::Text, Value::Bytes(bytes)) => String::from_utf8(bytes)
            .map_err(|_| ReadError::Invalid("MySQL returned invalid UTF-8 text."))?
            .into(),
        (Kind::Binary, Value::Bytes(bytes)) => json!({"base64": STANDARD.encode(bytes)}),
        (Kind::Date, Value::Date(y, m, d, ..)) => format!("{y:04}-{m:02}-{d:02}").into(),
        (Kind::Time(scale), Value::Time(negative, days, hours, minutes, seconds, micros)) => {
            let sign = if negative { "-" } else { "" };
            let hours = u64::from(days) * 24 + u64::from(hours);
            format!(
                "{sign}{hours:02}:{minutes:02}:{seconds:02}{}",
                fraction(micros, *scale)
            )
            .into()
        }
        (Kind::DateTime { scale, utc }, Value::Date(y, m, d, h, min, s, micros)) => {
            let (separator, zone) = if *utc { ('T', "Z") } else { (' ', "") };
            format!(
                "{y:04}-{m:02}-{d:02}{separator}{h:02}:{min:02}:{s:02}{}{zone}",
                fraction(micros, *scale)
            )
            .into()
        }
        _ => {
            return Err(ReadError::Invalid(
                "A MySQL value did not match its declared column type.",
            ));
        }
    })
}

pub(super) fn encode(
    row: Row,
    kinds: &[Kind],
    output: &mut [u8],
) -> Result<Option<usize>, ReadError> {
    #[derive(Serialize)]
    struct Record {
        row: Vec<Json>,
    }

    let mut cells = Vec::with_capacity(kinds.len());
    let mut remaining = output.len();
    for (value, kind) in row.unwrap().into_iter().zip(kinds) {
        if let Value::Bytes(bytes) = &value {
            // Check the minimum wire representation before allocating base64
            // or JSON strings. The bounded writer then checks the exact frame.
            let size = if matches!(kind, Kind::Binary) {
                base64::encoded_len(bytes.len(), true).unwrap_or(usize::MAX)
            } else {
                bytes.len()
            };
            let Some(rest) = remaining.checked_sub(size) else {
                return Ok(None);
            };
            remaining = rest;
        }
        cells.push(cell(value, kind)?);
    }
    let mut dst = Cursor::new(output);
    if serde_json::to_writer(&mut dst, &Record { row: cells }).is_err()
        || dst.write_all(b"\n").is_err()
    {
        return Ok(None);
    }
    Ok(Some(dst.position() as usize))
}
