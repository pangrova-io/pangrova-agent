use std::borrow::Cow;
use std::io::{self, Write};

use base64::{Engine, engine::general_purpose::STANDARD};
use serde::Serialize;
use tokio_postgres::{Column, Row, types::Type};

use super::ReadError;

mod numeric;
use numeric::Numeric;

pub(super) enum Kind {
    Bool,
    I16,
    I32,
    I64,
    Numeric,
    Text,
    Bytes,
}

pub(super) fn column_kinds(columns: &[Column]) -> Result<Vec<Kind>, ReadError> {
    columns
        .iter()
        .enumerate()
        .map(|(index, column)| {
            Ok(match *column.type_() {
                Type::BOOL => Kind::Bool,
                Type::INT2 => Kind::I16,
                Type::INT4 => Kind::I32,
                Type::INT8 => Kind::I64,
                Type::NUMERIC => Kind::Numeric,
                Type::TEXT | Type::VARCHAR | Type::BPCHAR => Kind::Text,
                Type::BYTEA => Kind::Bytes,
                _ => {
                    return Err(ReadError::UnsupportedType {
                        column: index + 1,
                        oid: column.type_().oid(),
                    });
                }
            })
        })
        .collect()
}

#[derive(Serialize)]
#[serde(untagged)]
enum Cell<'a> {
    Null,
    Bool(bool),
    Integer(i64),
    Text(Cow<'a, str>),
    Binary { base64: String },
}

// Serializing into a limited writer avoids materializing an arbitrarily large
// escaped JSON string just to discover that this row exceeds the byte budget.
struct Frame {
    bytes: Vec<u8>,
    limit: usize,
}

impl Write for Frame {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        if bytes.len() > self.limit - self.bytes.len() {
            return Err(io::ErrorKind::WriteZero.into());
        }
        self.bytes.extend_from_slice(bytes);
        Ok(bytes.len())
    }
    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

pub(super) fn encode(
    row: &Row,
    kinds: &[Kind],
    limit: usize,
) -> Result<Option<Vec<u8>>, ReadError> {
    let mut out = Frame {
        bytes: Vec::new(),
        limit,
    };
    if out.write_all(b"{\"row\":[").is_err() {
        return Ok(None);
    }
    for (index, kind) in kinds.iter().enumerate() {
        if index > 0 && out.write_all(b",").is_err() {
            return Ok(None);
        }
        let remaining = out.limit - out.bytes.len();
        let value = match kind {
            Kind::Bool => row.try_get::<_, Option<bool>>(index)?.map(Cell::Bool),
            Kind::I16 => row
                .try_get::<_, Option<i16>>(index)?
                .map(|n| Cell::Integer(n.into())),
            Kind::I32 => row
                .try_get::<_, Option<i32>>(index)?
                .map(|n| Cell::Integer(n.into())),
            Kind::I64 => row.try_get::<_, Option<i64>>(index)?.map(|n| {
                if n.unsigned_abs() <= 9_007_199_254_740_991 {
                    Cell::Integer(n)
                } else {
                    Cell::Text(n.to_string().into())
                }
            }),
            Kind::Numeric => match row.try_get::<_, Option<Numeric<'_>>>(index)? {
                Some(number) => {
                    if number.write_json(&mut out).is_err() {
                        return Ok(None);
                    }
                    continue;
                }
                None => None,
            },
            Kind::Text => row
                .try_get::<_, Option<&str>>(index)?
                .map(|s| Cell::Text(s.into())),
            Kind::Bytes => match row.try_get::<_, Option<&[u8]>>(index)? {
                Some(bytes) => {
                    if base64::encoded_len(bytes.len(), true).is_none_or(|size| size > remaining) {
                        return Ok(None);
                    }
                    Some(Cell::Binary {
                        base64: STANDARD.encode(bytes),
                    })
                }
                None => None,
            },
        }
        .unwrap_or(Cell::Null);
        if serde_json::to_writer(&mut out, &value).is_err() {
            return Ok(None);
        }
    }
    if out.write_all(b"]}\n").is_err() {
        return Ok(None);
    }
    Ok(Some(out.bytes))
}
