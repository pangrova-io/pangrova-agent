use std::error::Error;
use std::io::{self, Write};

use tokio_postgres::types::{FromSql, Type};

/// PostgreSQL numeric_send emits a header followed by big-endian base-10000
/// groups. Keep the groups borrowed and write directly into the row budget.
pub(super) struct Numeric<'a> {
    weight: i32,
    scale: usize,
    sign: u16,
    groups: &'a [[u8; 2]],
}

const POSITIVE: u16 = 0x0000;
const NEGATIVE: u16 = 0x4000;
const NAN: u16 = 0xc000;
const POS_INFINITY: u16 = 0xd000;
const NEG_INFINITY: u16 = 0xf000;

impl<'a> FromSql<'a> for Numeric<'a> {
    fn accepts(ty: &Type) -> bool {
        *ty == Type::NUMERIC
    }

    fn from_sql(_ty: &Type, raw: &'a [u8]) -> Result<Self, Box<dyn Error + Sync + Send>> {
        let (header, groups) = raw.split_at_checked(8).ok_or("Missing numeric header")?;
        let count = usize::from(u16::from_be_bytes([header[0], header[1]]));
        let weight = i32::from(i16::from_be_bytes([header[2], header[3]]));
        let sign = u16::from_be_bytes([header[4], header[5]]);
        let scale = usize::from(u16::from_be_bytes([header[6], header[7]]));
        let (groups, remainder) = groups.as_chunks::<2>();
        if !remainder.is_empty()
            || groups.len() != count
            || scale > 0x3fff
            || !matches!(
                sign,
                POSITIVE | NEGATIVE | NAN | POS_INFINITY | NEG_INFINITY
            )
            || groups
                .iter()
                .any(|&pair| u16::from_be_bytes(pair) >= 10_000)
        {
            return Err("Invalid PostgreSQL numeric value".into());
        }
        Ok(Self {
            weight,
            scale,
            sign,
            groups,
        })
    }
}

impl Numeric<'_> {
    fn group(&self, exponent: i32) -> u16 {
        let Ok(index) = usize::try_from(self.weight - exponent) else {
            return 0;
        };
        self.groups
            .get(index)
            .copied()
            .map(u16::from_be_bytes)
            .unwrap_or(0)
    }

    pub(super) fn write_json(&self, output: &mut impl Write) -> io::Result<()> {
        match self.sign {
            NAN => return output.write_all(br#""NaN""#),
            POS_INFINITY => return output.write_all(br#""Infinity""#),
            NEG_INFINITY => return output.write_all(br#""-Infinity""#),
            _ => {}
        }

        output.write_all(b"\"")?;
        if self.sign == NEGATIVE {
            output.write_all(b"-")?;
        }
        if self.weight < 0 || self.groups.is_empty() {
            output.write_all(b"0")?;
        } else {
            write!(output, "{}", self.group(self.weight))?;
            for exponent in (0..self.weight).rev() {
                write!(output, "{:04}", self.group(exponent))?;
            }
        }
        if self.scale > 0 {
            output.write_all(b".")?;
            for (index, offset) in (0..self.scale).step_by(4).enumerate() {
                let width = (self.scale - offset).min(4);
                let group = self.group(-1 - index as i32) / 10_u16.pow((4 - width) as u32);
                write!(output, "{group:0width$}")?;
            }
        }
        output.write_all(b"\"")
    }
}
