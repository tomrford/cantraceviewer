use fdeflate::{DecompressionError, Decompressor};

pub(crate) enum InflateError {
    Header,
    Dictionary,
    Size,
    Deflate(DecompressionError),
    OutOfMemory,
}

pub(crate) fn inflate(input: &[u8], expected_len: usize) -> Result<Vec<u8>, InflateError> {
    if input.len() < 6 {
        return Err(InflateError::Header);
    }

    let compression_method = input[0] & 0x0f;
    let window_size = input[0] >> 4;
    let header_check = u16::from_be_bytes([input[0], input[1]]);
    if compression_method != 8 || window_size > 7 || !header_check.is_multiple_of(31) {
        return Err(InflateError::Header);
    }
    if input[1] & 0x20 != 0 {
        return Err(InflateError::Dictionary);
    }

    let mut output = Vec::new();
    output
        .try_reserve_exact(expected_len)
        .map_err(|_| InflateError::OutOfMemory)?;
    output.resize(expected_len, 0);

    let mut decoder = Decompressor::new();
    let (consumed, produced) = decoder
        .read(input, &mut output, 0, true)
        .map_err(InflateError::Deflate)?;
    if decoder.is_done() {
        return (consumed == input.len() && produced == expected_len)
            .then_some(output)
            .ok_or(InflateError::Size);
    }
    if produced != expected_len {
        return Err(InflateError::Size);
    }

    // An exactly full buffer can leave the checksum unread. Give the decoder
    // one byte to finish and reject any further decompressed data.
    output
        .try_reserve_exact(1)
        .map_err(|_| InflateError::OutOfMemory)?;
    output.push(0);
    let (additional_consumed, additional_produced) = decoder
        .read(&input[consumed..], &mut output, produced, true)
        .map_err(InflateError::Deflate)?;
    output.truncate(expected_len);

    (decoder.is_done() && consumed + additional_consumed == input.len() && additional_produced == 0)
        .then_some(output)
        .ok_or(InflateError::Size)
}
