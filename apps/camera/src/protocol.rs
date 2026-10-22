use crate::error::Error;
use bytes::Bytes;

pub const HEADER_LEN: usize = 28;

#[derive(Clone, Debug)]
pub struct Frame {
    pub wire: Bytes,
    pub sequence: u64,
    pub timestamp_us: u64,
}

pub fn decode(wire: Bytes, max_jpeg: usize) -> Result<Frame, Error> {
    if wire.len() < HEADER_LEN || &wire[..4] != b"JPR1" || wire[4] != 1 || wire[5..8] != [0; 3] {
        return Err(Error::Protocol("header"));
    }
    let sequence = u64::from_be_bytes(wire[8..16].try_into().expect("checked header length"));
    let timestamp_us = u64::from_be_bytes(wire[16..24].try_into().expect("checked header length"));
    let len = u32::from_be_bytes(wire[24..28].try_into().expect("checked header length")) as usize;
    if len < 4 || len > max_jpeg || len != wire.len() - HEADER_LEN {
        return Err(Error::Protocol("JPEG length"));
    }
    if wire[HEADER_LEN..HEADER_LEN + 2] != [0xff, 0xd8] || wire[wire.len() - 2..] != [0xff, 0xd9] {
        return Err(Error::Protocol("JPEG markers"));
    }
    Ok(Frame {
        wire,
        sequence,
        timestamp_us,
    })
}

#[cfg(test)]
pub(crate) fn fixture(sequence: u64) -> Bytes {
    let mut wire = vec![0; HEADER_LEN];
    wire[..4].copy_from_slice(b"JPR1");
    wire[4] = 1;
    wire[8..16].copy_from_slice(&sequence.to_be_bytes());
    wire[16..24].copy_from_slice(&123456u64.to_be_bytes());
    wire[24..28].copy_from_slice(&4u32.to_be_bytes());
    wire.extend_from_slice(&[0xff, 0xd8, 0xff, 0xd9]);
    wire.into()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn golden_encoding_and_zero_copy_decoding() {
        let wire = fixture(0x0102030405060708);
        assert_eq!(
            &wire[..28],
            &[
                74, 80, 82, 49, 1, 0, 0, 0, 1, 2, 3, 4, 5, 6, 7, 8, 0, 0, 0, 0, 0, 1, 226, 64, 0,
                0, 0, 4
            ]
        );
        let frame = decode(wire.clone(), 4).unwrap();
        assert_eq!(frame.sequence, 0x0102030405060708);
        assert_eq!(frame.timestamp_us, 123456);
        assert_eq!(frame.wire.as_ptr(), wire.as_ptr());
    }

    #[test]
    fn rejects_malformed_and_oversized_frames() {
        let valid = fixture(1);
        for len in 0..HEADER_LEN {
            assert!(decode(valid.slice(..len), 4).is_err());
        }
        for offset in [0, 4, 5, 6, 7, 24, 27, 28, 31] {
            let mut bad = valid.to_vec();
            bad[offset] ^= 1;
            assert!(decode(bad.into(), 4).is_err(), "offset {offset}");
        }
        assert!(decode(valid, 3).is_err());
    }
}
