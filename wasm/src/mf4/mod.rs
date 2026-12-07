mod block;
mod decode;
mod error;

use std::collections::BTreeMap;

use fdeflate::{DecompressionError, Decompressor};
use serde::Serialize;

use crate::trace::Trace;

use block::{DataSource, FileIndex, is_arxml_attachment, is_dbc_attachment, parse_index};
use decode::{
    NativeSignal, decode_native_signal, duration_ns, native_signals, parse_raw_trace,
    scan_native_records,
};
pub(crate) use error::Mf4Error;

const ABSOLUTE_TIME_THRESHOLD_SECONDS: f64 = 100_000_000.0;
const ABSOLUTE_TIME_THRESHOLD_NS: u64 = 100_000_000_000_000_000;

#[derive(Debug)]
pub(crate) struct Document {
    bytes: Vec<u8>,
    index: FileIndex,
    signals: Vec<NativeSignal>,
    embedded_dbcs: Vec<EmbeddedDbc>,
    warnings: Vec<String>,
    time_offset_seconds: f64,
    max_data_bytes: usize,
}

#[derive(Debug, Serialize)]
pub(crate) struct EmbeddedDbc {
    #[serde(skip)]
    attachment_index: usize,
    name: String,
}

#[derive(Serialize)]
pub(crate) struct SignalCatalog<'a> {
    groups: Vec<SignalGroup<'a>>,
}

#[derive(Serialize)]
struct SignalGroup<'a> {
    name: &'a str,
    signals: Vec<CatalogSignal<'a>>,
}

#[derive(Serialize)]
struct CatalogSignal<'a> {
    id: u32,
    name: &'a str,
    unit: &'a str,
}

pub(crate) fn empty_signal_catalog() -> SignalCatalog<'static> {
    SignalCatalog { groups: Vec::new() }
}

impl Document {
    pub(crate) fn parse(
        bytes: Vec<u8>,
        max_dbc_bytes: usize,
        max_data_bytes: usize,
    ) -> Result<(Trace, Self), Mf4Error> {
        let index = parse_index(&bytes, max_dbc_bytes)?;
        let source = DataSource::new(&bytes, &index, max_data_bytes);
        let mut trace = parse_raw_trace(&source, &index)?;
        let mut signals = native_signals(&index);
        let native = scan_native_records(&source, &index)?;
        signals.retain(|signal| {
            native
                .populated
                .contains(&(signal.data_group_index, signal.group_index))
        });
        if trace.data_frame_count == 0 && signals.is_empty() {
            return Err(Mf4Error::NoPlottableData);
        }
        let native_range = native.range;
        let raw_minimum = trace.frames.iter().map(|frame| frame.timestamp_ns).min();
        let (raw_time_offset_ns, time_offset_seconds) =
            time_offsets(raw_minimum, native_range.map(|(minimum, _)| minimum))?;
        normalize_raw_timestamps(&mut trace, raw_time_offset_ns)?;
        if let Some((_, maximum)) = native_range {
            let duration = duration_ns(maximum - time_offset_seconds)?;
            trace.last_data_timestamp_ns = Some(
                trace
                    .last_data_timestamp_ns
                    .map_or(duration, |raw_duration| raw_duration.max(duration)),
            );
        }
        let (embedded_dbcs, warnings) = classify_attachments(&index, max_dbc_bytes);
        Ok((
            trace,
            Self {
                bytes,
                index,
                signals,
                embedded_dbcs,
                warnings,
                time_offset_seconds,
                max_data_bytes,
            },
        ))
    }

    pub(crate) fn signal_catalog(&self) -> SignalCatalog<'_> {
        let mut grouped: BTreeMap<(usize, usize), Vec<&NativeSignal>> = BTreeMap::new();
        for signal in &self.signals {
            grouped
                .entry((signal.data_group_index, signal.group_index))
                .or_default()
                .push(signal);
        }
        SignalCatalog {
            groups: grouped
                .into_values()
                .map(|signals| SignalGroup {
                    name: &signals[0].group_name,
                    signals: signals
                        .iter()
                        .map(|signal| CatalogSignal {
                            id: signal.id,
                            name: &signal.name,
                            unit: &signal.unit,
                        })
                        .collect(),
                })
                .collect(),
        }
    }

    pub(crate) fn embedded_dbcs(&self) -> &[EmbeddedDbc] {
        &self.embedded_dbcs
    }

    pub(crate) fn warnings(&self) -> &[String] {
        &self.warnings
    }

    pub(crate) fn embedded_dbc_bytes(&self, index: usize) -> Option<&[u8]> {
        let dbc = self.embedded_dbcs.get(index)?;
        self.index.attachments[dbc.attachment_index].data.as_deref()
    }

    pub(crate) fn decode_signal(&self, signal_id: u32) -> Result<Vec<f64>, Mf4Error> {
        decode_native_signal(
            &DataSource::new(&self.bytes, &self.index, self.max_data_bytes),
            &self.index,
            &self.signals,
            signal_id,
            self.time_offset_seconds,
        )
    }
}

fn classify_attachments(
    index: &FileIndex,
    max_dbc_bytes: usize,
) -> (Vec<EmbeddedDbc>, Vec<String>) {
    let mut dbcs = Vec::new();
    let mut warnings = Vec::new();
    for (attachment_index, attachment) in index.attachments.iter().enumerate() {
        if is_arxml_attachment(&attachment.name, &attachment.mime) {
            warnings.push(format!(
                "Embedded ARXML attachment \"{}\" is not supported yet; see issue #115.",
                display_attachment_name(&attachment.name, "ARXML")
            ));
            continue;
        }
        if !is_dbc_attachment(&attachment.name, &attachment.mime) {
            continue;
        }
        if !attachment.is_embedded {
            warnings.push(format!(
                "DBC attachment \"{}\" is external and cannot be opened from this MF4 file.",
                display_attachment_name(&attachment.name, "DBC")
            ));
            continue;
        }
        if attachment.original_size > max_dbc_bytes {
            warnings.push(format!(
                "Embedded DBC \"{}\" exceeds the {max_dbc_bytes} byte DBC limit.",
                display_attachment_name(&attachment.name, "DBC")
            ));
            continue;
        }
        if attachment.data.is_none() {
            continue;
        }
        dbcs.push(EmbeddedDbc {
            attachment_index,
            name: display_attachment_name(&attachment.name, "embedded.dbc").to_owned(),
        });
    }
    (dbcs, warnings)
}

fn time_offsets(
    raw_minimum_ns: Option<u64>,
    native_minimum: Option<f64>,
) -> Result<(u64, f64), Mf4Error> {
    let raw_absolute = raw_minimum_ns.filter(|minimum| *minimum >= ABSOLUTE_TIME_THRESHOLD_NS);
    let native_absolute =
        native_minimum.filter(|minimum| *minimum >= ABSOLUTE_TIME_THRESHOLD_SECONDS);
    Ok(match (raw_absolute, native_absolute) {
        (Some(raw), Some(native)) => {
            let shared_ns = raw.min(duration_ns(native)?);
            (shared_ns, shared_ns as f64 / 1_000_000_000.0)
        }
        (Some(raw), None) => (raw, 0.0),
        (None, Some(native)) => (0, native),
        (None, None) => (0, 0.0),
    })
}

fn normalize_raw_timestamps(trace: &mut Trace, offset_ns: u64) -> Result<(), Mf4Error> {
    if offset_ns == 0 {
        return Ok(());
    }
    for frame in &mut trace.frames {
        frame.timestamp_ns = frame
            .timestamp_ns
            .checked_sub(offset_ns)
            .ok_or(Mf4Error::InvalidTimestamp)?;
    }
    trace.last_data_timestamp_ns = trace
        .last_data_timestamp_ns
        .map(|timestamp| {
            timestamp
                .checked_sub(offset_ns)
                .ok_or(Mf4Error::InvalidTimestamp)
        })
        .transpose()?;
    Ok(())
}

fn display_attachment_name<'a>(name: &'a str, fallback: &'a str) -> &'a str {
    if name.trim().is_empty() {
        fallback
    } else {
        name
    }
}

pub(super) fn inflate_zlib(input: &[u8], expected_len: usize) -> Result<Vec<u8>, Mf4Error> {
    if input.len() < 6 {
        return Err(Mf4Error::InvalidCompressedData);
    }
    let compression_method = input[0] & 0x0f;
    let window_size = input[0] >> 4;
    let header_check = u16::from_be_bytes([input[0], input[1]]);
    if compression_method != 8 || window_size > 7 || !header_check.is_multiple_of(31) {
        return Err(Mf4Error::InvalidCompressedData);
    }
    if input[1] & 0x20 != 0 {
        return Err(Mf4Error::InvalidCompressedData);
    }

    let mut output = Vec::new();
    output
        .try_reserve_exact(expected_len)
        .map_err(|_| Mf4Error::OutOfMemory)?;
    output.resize(expected_len, 0);
    let mut decoder = Decompressor::new();
    let (consumed, produced) = decoder
        .read(input, &mut output, 0, true)
        .map_err(map_decompression_error)?;
    if decoder.is_done() {
        return (consumed == input.len() && produced == expected_len)
            .then_some(output)
            .ok_or(Mf4Error::InvalidCompressedData);
    }
    if produced != expected_len {
        return Err(Mf4Error::InvalidCompressedData);
    }
    output
        .try_reserve_exact(1)
        .map_err(|_| Mf4Error::OutOfMemory)?;
    output.push(0);
    let (additional_consumed, additional_produced) = decoder
        .read(&input[consumed..], &mut output, produced, true)
        .map_err(map_decompression_error)?;
    output.truncate(expected_len);
    (decoder.is_done() && consumed + additional_consumed == input.len() && additional_produced == 0)
        .then_some(output)
        .ok_or(Mf4Error::InvalidCompressedData)
}

fn map_decompression_error(_error: DecompressionError) -> Mf4Error {
    Mf4Error::InvalidCompressedData
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mf4::block::Attachment;
    use crate::trace::Frame;

    #[test]
    fn parses_raw_can_event_groups() {
        let (trace, document) = Document::parse(
            include_bytes!("../../tests/fixtures/mf4/raw-can.mf4").to_vec(),
            1024,
            168,
        )
        .unwrap();

        assert_eq!(trace.data_frame_count, 2);
        assert_eq!(trace.frames.len(), 4);
        assert_eq!(
            trace.payloads,
            [1, 2, 3, 4, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 0xaa, 0xbb]
        );
        assert!(document.signals.is_empty());
        assert!(matches!(
            Document::parse(
                include_bytes!("../../tests/fixtures/mf4/raw-can.mf4").to_vec(),
                1024,
                167
            ),
            Err(Mf4Error::DataLimitExceeded(167))
        ));
    }

    #[test]
    fn parses_unsorted_and_transposed_compressed_records() {
        let (unsorted, _) = Document::parse(
            include_bytes!("../../tests/fixtures/mf4/raw-unsorted.mf4").to_vec(),
            1024,
            4096,
        )
        .unwrap();
        let (compressed, _) = Document::parse(
            include_bytes!("../../tests/fixtures/mf4/raw-transposed-dz.mf4").to_vec(),
            1024,
            4096,
        )
        .unwrap();

        assert_eq!(unsorted.data_frame_count, 2);
        assert_eq!(unsorted.frames.len(), 4);
        assert_eq!(compressed.data_frame_count, 1);
        assert_eq!(compressed.payloads, [1, 2, 3, 4]);
    }

    fn data_frames(trace: &Trace) -> impl Iterator<Item = &Frame> {
        trace
            .frames
            .iter()
            .filter(|frame| frame.kind == crate::trace::FrameKind::Data)
    }

    #[test]
    fn opens_unfinalized_canedge_logs_with_virtual_source_channels() {
        let mut bytes =
            include_bytes!("../../tests/fixtures/mf4/canedge-fw0109-unfinalized.mf4").to_vec();
        let mut append = |record_id: u8, record: &[u8]| {
            bytes.push(record_id);
            bytes.extend_from_slice(record);
        };
        // A CAN1_Rx_FD_DLC_over_8 frame: 48-bit time, ID, DLC 9 (12 bytes) and a 32-bit offset
        // to its payload, the second value of its VLSD group.
        let payload: Vec<u8> = (0x10..0x1c).collect();
        append(72, &[0x80, 0x84, 0x1e, 0, 0, 0, 0x23, 0x01, 9, 4, 0, 0, 0]);
        append(73, &0_u32.to_le_bytes());
        append(73, &[&12_u32.to_le_bytes()[..], &payload].concat());
        // CAN1_Errors and LIN1_Frame records, which are bus events rather than native signals.
        append(84, &[0x80, 0x84, 0x1e, 0, 0, 0, 3]);
        append(
            128,
            &[
                0x80, 0x84, 0x1e, 0, 0, 0, 0x12, 0x88, 0, 0, 0, 0, 0, 0, 0, 0,
            ],
        );
        // Power is cut after a CAN9_Rx_FD_DLC_over_8 frame, before its group's first payload.
        append(40, &[0x80, 0x84, 0x1e, 0, 0, 0, 0x23, 0x01, 9, 0, 0, 0, 0]);
        let (trace, document) = Document::parse(bytes, 1024, 1 << 20).unwrap();

        // The per-group frame counts published with the sample: CAN1_Rx, CAN1_Rx_IDE, CAN9_Rx;
        // plus the appended CAN FD frame.
        let mut counts = BTreeMap::new();
        for frame in data_frames(&trace) {
            let id = frame.id.unwrap();
            let channel = frame.source.channel.map(|channel| channel.get());
            *counts
                .entry((channel, id.is_extended(), frame.source.direction))
                .or_insert(0) += 1;
            if id.is_extended() {
                assert_eq!(id.value(), 0x18ff_0010);
            } else {
                assert!(matches!(id.value(), 0x100 | 0x101 | 0x123));
            }
        }
        let rx = crate::trace::Direction::Rx;
        assert_eq!(
            counts.into_iter().collect::<Vec<_>>(),
            [
                ((Some(1), false, rx), 1605 + 1),
                ((Some(1), true, rx), 518),
                ((Some(9), false, rx), 320),
            ]
        );
        let fd = data_frames(&trace).last().unwrap();
        assert!(fd.is_fd);
        assert_eq!(fd.id.unwrap().value(), 0x123);
        assert_eq!(trace.payload(fd).unwrap(), payload);
        assert!(document.signal_catalog().groups.is_empty());
    }

    #[test]
    fn hides_empty_native_groups_and_rejects_files_with_no_records() {
        // Hybrid file whose decoded measurement group has 0 cycles: raw CAN frames still open,
        // and the empty native group stays hidden.
        let mut hybrid =
            include_bytes!("../../tests/fixtures/mf4/hybrid-embedded-dbc.mf4").to_vec();
        hybrid[9784..9792].copy_from_slice(&0_u64.to_le_bytes());
        let (trace, document) = Document::parse(hybrid, 4096, 1 << 20).unwrap();
        assert_eq!(trace.data_frame_count, 2);
        assert!(document.signal_catalog().groups.is_empty());

        // Decoded-only file whose sole measurement group has 0 cycles has nothing plottable.
        let mut decoded = include_bytes!("../../tests/fixtures/mf4/decoded-channels.mf4").to_vec();
        decoded[1520..1528].copy_from_slice(&0_u64.to_le_bytes());
        assert!(matches!(
            Document::parse(decoded, 1024, 1 << 20),
            Err(Mf4Error::NoPlottableData)
        ));
    }

    #[test]
    fn reads_canedge_payloads_from_a_vlsd_channel_group() {
        let (trace, _) = Document::parse(
            include_bytes!("../../tests/fixtures/mf4/canedge-vlsd-unfinalized.mf4").to_vec(),
            1024,
            1 << 20,
        )
        .unwrap();

        assert_eq!(trace.data_frame_count, 1815);
        let first = data_frames(&trace).next().unwrap();
        assert_eq!(first.id.unwrap().value(), 0x0cf0_0300);
        assert_eq!(
            trace.payload(first).unwrap(),
            [0xff, 0xfe, 0x00, 0xff, 0xff, 0xff, 0x00, 0xff]
        );
        let last = data_frames(&trace).last().unwrap();
        assert_eq!(trace.payload(last).unwrap().len(), 8);
    }

    #[test]
    fn drops_incomplete_records_at_the_end_of_an_unfinalized_file() {
        let bytes = include_bytes!("../../tests/fixtures/mf4/canedge-vlsd-unfinalized.mf4");
        // The file ends with a frame record (1 + 22 bytes) and then its payload (1 + 4 + 8 bytes).
        for (cut, frames) in [(3, 1814), (13, 1814), (14, 1814), (16, 1814), (37, 1813)] {
            let (trace, _) =
                Document::parse(bytes[..bytes.len() - cut].to_vec(), 1024, 1 << 20).unwrap();
            assert_eq!(trace.data_frame_count, frames, "cut {cut}");
        }
    }

    #[test]
    fn rejects_unfinalized_files_needing_unsupported_recovery() {
        let original = include_bytes!("../../tests/fixtures/mf4/canedge-vlsd-unfinalized.mf4");
        let with_flags = |offset: usize, flags: u16| {
            let mut bytes = original.to_vec();
            bytes[offset..offset + 2].copy_from_slice(&flags.to_le_bytes());
            bytes
        };
        // The header comment was written after the open DT block, so its data cannot run to the
        // end of the file.
        let mut later_block = original.to_vec();
        let address = later_block.len() as u64;
        later_block[128..136].copy_from_slice(&address.to_le_bytes());
        later_block.extend_from_slice(b"##MD\0\0\0\0");
        later_block.extend_from_slice(&24_u64.to_le_bytes());
        later_block.extend_from_slice(&0_u64.to_le_bytes());
        for bytes in [with_flags(60, 0x10), with_flags(62, 0x01), later_block] {
            assert!(matches!(
                Document::parse(bytes, 1024, 1 << 20),
                Err(Mf4Error::UnsupportedUnfinalized)
            ));
        }
    }

    #[test]
    fn rejects_stale_dt_lengths_in_multiple_data_groups() {
        let mut bytes = include_bytes!("../../tests/fixtures/mf4/hybrid-embedded-dbc.mf4").to_vec();
        bytes[..8].copy_from_slice(b"UnFinMF ");
        bytes[60..62].copy_from_slice(&0x05_u16.to_le_bytes());
        // Move the raw CAN and decoded measurement DT blocks together to EOF, then mark both
        // lengths stale. The second DT bounds the first, even though no metadata comes after it.
        for (data_link, block) in [(1624, 552..600), (1688, 600..696)] {
            let address = bytes.len();
            bytes[data_link..data_link + 8].copy_from_slice(&(address as u64).to_le_bytes());
            bytes.extend_from_within(block);
            bytes[address + 8..address + 16].copy_from_slice(&24_u64.to_le_bytes());
        }

        assert!(matches!(
            Document::parse(bytes, 4096, 1 << 20),
            Err(Mf4Error::UnsupportedUnfinalized)
        ));
    }

    #[test]
    fn reports_embedded_arxml_as_separate_unsupported_work() {
        let index = FileIndex {
            measurement_start_ms: None,
            unfinalized: false,
            open_data_block: None,
            data_groups: Vec::new(),
            attachments: vec![Attachment {
                name: "network.arxml".to_owned(),
                mime: "application/x-arxml".to_owned(),
                is_embedded: true,
                original_size: 10,
                data: None,
            }],
        };

        let (dbcs, warnings) = classify_attachments(&index, 12);

        assert!(dbcs.is_empty());
        assert_eq!(
            warnings,
            ["Embedded ARXML attachment \"network.arxml\" is not supported yet; see issue #115."]
        );
    }

    #[test]
    fn aligns_absolute_raw_and_native_timestamps_to_a_shared_origin() {
        let raw_minimum_ns = 134_217_728_250_000_000;
        let native_minimum = 134_217_728.5;
        let (raw_offset_ns, native_offset) =
            time_offsets(Some(raw_minimum_ns), Some(native_minimum)).unwrap();
        assert_eq!(raw_offset_ns, raw_minimum_ns);
        assert_eq!(native_offset, 134_217_728.25);

        let mut trace = Trace {
            frames: vec![
                Frame {
                    timestamp_ns: raw_minimum_ns,
                    ..Frame::default()
                },
                Frame {
                    timestamp_ns: raw_minimum_ns + 250_000_000,
                    ..Frame::default()
                },
            ],
            last_data_timestamp_ns: Some(raw_minimum_ns + 250_000_000),
            ..Trace::default()
        };
        normalize_raw_timestamps(&mut trace, raw_offset_ns).unwrap();

        assert_eq!(trace.frames[0].timestamp_ns, 0);
        assert_eq!(trace.frames[1].timestamp_ns, 250_000_000);
        assert_eq!(trace.last_data_timestamp_ns, Some(250_000_000));
        assert_eq!(
            time_offsets(Some(100_000_000), Some(native_minimum)).unwrap(),
            (0, native_minimum)
        );
    }
}
