use crate::trace::{CanId, Frame, FrameKind, Trace, fd_payload_length_from_dlc};

use super::Mf4Error;
use super::block::{Channel, ChannelGroup, DataGroup, DataSource, FileIndex};

const VLSD_CHANNEL: u8 = 1;
const VIRTUAL_DATA_CHANNEL: u8 = 6;

#[derive(Clone, Debug)]
pub(super) struct NativeSignal {
    pub(super) id: u32,
    pub(super) data_group_index: usize,
    pub(super) group_index: usize,
    pub(super) channel_address: u64,
    pub(super) group_name: String,
    pub(super) name: String,
    pub(super) unit: String,
}

fn is_native_group(group: &ChannelGroup) -> bool {
    !group.is_bus_event() && raw_plan(group).is_none() && master_channel(group).is_some()
}

pub(super) fn native_signals(index: &FileIndex) -> Vec<NativeSignal> {
    let mut signals = Vec::new();
    for (data_group_index, data_group) in index.data_groups.iter().enumerate() {
        for (group_index, group) in data_group.groups.iter().enumerate() {
            if !is_native_group(group) {
                continue;
            }
            for channel in &group.channels {
                if channel.channel_type != 0 || !channel.is_numeric() || channel.name.is_empty() {
                    continue;
                }
                let Ok(id) = u32::try_from(signals.len()) else {
                    break;
                };
                signals.push(NativeSignal {
                    id,
                    data_group_index,
                    group_index,
                    channel_address: channel.address,
                    group_name: group.name.clone(),
                    name: channel.name.clone(),
                    unit: channel.unit.clone(),
                });
            }
        }
    }
    signals
}

pub(super) fn parse_raw_trace(
    source: &DataSource<'_>,
    index: &FileIndex,
) -> Result<Trace, Mf4Error> {
    let mut trace = Trace {
        measurement_start_ms: index.measurement_start_ms,
        ..Trace::default()
    };

    for data_group in &index.data_groups {
        let plans: Vec<_> = data_group.groups.iter().map(raw_plan).collect();
        if plans.iter().all(Option::is_none) {
            continue;
        }
        let data = source.collect(data_group.data_address)?;
        let signal_data = SignalData::collect(source, index, data_group, &data, &plans)?;
        walk_records(index, data_group, &data, |record| {
            let Record::Fixed {
                group_index,
                cycle,
                bytes,
            } = record
            else {
                return Ok(());
            };
            let Some(plan) = plans[group_index].as_ref() else {
                return Ok(());
            };
            let group = &data_group.groups[group_index];
            append_raw_frame(&mut trace, group, plan, &signal_data, cycle, bytes)
        })?;
    }

    Ok(trace)
}

/// Variable-length payload streams, keyed by the address a VLSD channel's data link names: a VLSD
/// channel group in the same data group, or a signal data block chain. Each value in a stream is a
/// 32-bit little-endian length followed by that many bytes; a record holds the value's offset.
#[derive(Default)]
struct SignalData {
    streams: Vec<(u64, Vec<u8>)>,
    /// An unfinalized file may end between a record and the value it points to.
    unfinalized: bool,
}

impl SignalData {
    fn collect(
        source: &DataSource<'_>,
        index: &FileIndex,
        data_group: &DataGroup,
        data: &[u8],
        plans: &[Option<RawPlan>],
    ) -> Result<Self, Mf4Error> {
        let links: Vec<u64> = plans
            .iter()
            .flatten()
            .filter_map(|plan| plan.data_bytes.as_ref())
            .filter(|channel| channel.channel_type == VLSD_CHANNEL && channel.data_link != 0)
            .map(|channel| channel.data_link)
            .collect();
        let mut signal_data = Self {
            unfinalized: index.unfinalized,
            ..Self::default()
        };
        if links.is_empty() {
            return Ok(signal_data);
        }
        let in_group = |link: &u64| data_group.groups.iter().any(|group| group.address == *link);
        if links.iter().any(in_group) {
            walk_records(index, data_group, data, |record| {
                let Record::Vlsd { group_index, bytes } = record else {
                    return Ok(());
                };
                let address = data_group.groups[group_index].address;
                if links.contains(&address) {
                    let stream = match signal_data.position(address) {
                        Some(position) => &mut signal_data.streams[position].1,
                        None => {
                            signal_data.streams.push((address, Vec::new()));
                            &mut signal_data.streams.last_mut().expect("pushed").1
                        }
                    };
                    stream
                        .try_reserve(bytes.len())
                        .map_err(|_| Mf4Error::OutOfMemory)?;
                    stream.extend_from_slice(bytes);
                }
                Ok(())
            })?;
        }
        for link in links {
            if !in_group(&link) && signal_data.position(link).is_none() {
                signal_data.streams.push((link, source.collect(link)?));
            }
        }
        Ok(signal_data)
    }

    fn position(&self, link: u64) -> Option<usize> {
        self.streams
            .iter()
            .position(|(address, _)| *address == link)
    }

    fn stream(&self, link: u64) -> Option<&[u8]> {
        self.position(link)
            .map(|position| &self.streams[position].1[..])
    }

    /// The value at `offset`, or `None` when an unfinalized file ends before it was written.
    fn value(&self, channel: &Channel, offset: u64) -> Result<Option<&[u8]>, Mf4Error> {
        let stream = self
            .stream(channel.data_link)
            .ok_or_else(|| Mf4Error::UnsupportedChannel(channel.name.clone()))?;
        let offset = usize::try_from(offset).map_err(|_| Mf4Error::InvalidRecord)?;
        if self.unfinalized && offset >= stream.len() {
            return Ok(None);
        }
        let length = stream
            .get(offset..offset.saturating_add(4))
            .ok_or(Mf4Error::InvalidRecord)?;
        let length = usize::try_from(u32::from_le_bytes(length.try_into().expect("four bytes")))
            .map_err(|_| Mf4Error::InvalidRecord)?;
        stream
            .get(offset + 4..(offset + 4).saturating_add(length))
            .map(Some)
            .ok_or(Mf4Error::InvalidRecord)
    }
}

pub(super) fn decode_native_signal(
    source: &DataSource<'_>,
    index: &FileIndex,
    signals: &[NativeSignal],
    signal_id: u32,
    time_offset_seconds: f64,
) -> Result<Vec<f64>, Mf4Error> {
    let signal = signals
        .iter()
        .find(|signal| signal.id == signal_id)
        .ok_or(Mf4Error::SignalNotFound)?;
    let data_group = index
        .data_groups
        .get(signal.data_group_index)
        .ok_or(Mf4Error::SignalNotFound)?;
    let group = data_group
        .groups
        .get(signal.group_index)
        .ok_or(Mf4Error::SignalNotFound)?;
    let channel = group
        .channels
        .iter()
        .find(|channel| channel.address == signal.channel_address)
        .ok_or(Mf4Error::SignalNotFound)?;
    let master = master_channel(group).ok_or(Mf4Error::SignalNotFound)?;
    let data = source.collect(data_group.data_address)?;
    let mut times = Vec::new();
    let mut values = Vec::new();
    walk_records(index, data_group, &data, |record| {
        let Record::Fixed {
            group_index,
            bytes: record,
            ..
        } = record
        else {
            return Ok(());
        };
        if group_index != signal.group_index
            || !channel_is_valid(record, group, master)
            || !channel_is_valid(record, group, channel)
        {
            return Ok(());
        }
        let time_seconds = decode_physical(record, master)? - time_offset_seconds;
        let value = decode_physical(record, channel)?;
        if time_seconds.is_finite() && value.is_finite() {
            times.push(time_seconds * 1_000.0);
            values.push(value);
        }
        Ok(())
    })?;
    if !times.is_sorted() {
        let mut order: Vec<_> = (0..times.len()).collect();
        order.sort_by(|&a, &b| times[a].partial_cmp(&times[b]).unwrap());
        return Ok(order
            .iter()
            .map(|&i| times[i])
            .chain(order.iter().map(|&i| values[i]))
            .collect());
    }
    times.extend(values);
    Ok(times)
}

pub(super) struct NativeScan {
    /// Earliest and latest master timestamps, in seconds, across all native records.
    pub(super) range: Option<(f64, f64)>,
    /// `(data group, channel group)` pairs holding at least one record with a valid timestamp.
    pub(super) populated: Vec<(usize, usize)>,
}

pub(super) fn scan_native_records(
    source: &DataSource<'_>,
    index: &FileIndex,
) -> Result<NativeScan, Mf4Error> {
    let mut range: Option<(f64, f64)> = None;
    let mut populated = Vec::new();
    for (data_group_index, data_group) in index.data_groups.iter().enumerate() {
        let is_native: Vec<bool> = data_group
            .groups
            .iter()
            .map(|group| {
                is_native_group(group)
                    && group.channels.iter().any(|channel| {
                        channel.channel_type == 0
                            && channel.is_numeric()
                            && !channel.name.is_empty()
                    })
            })
            .collect();
        if !is_native.iter().any(|&native| native) {
            continue;
        }
        let data = source.collect(data_group.data_address)?;
        walk_records(index, data_group, &data, |record| {
            let Record::Fixed {
                group_index,
                bytes: record,
                ..
            } = record
            else {
                return Ok(());
            };
            if !is_native[group_index] {
                return Ok(());
            }
            let group = &data_group.groups[group_index];
            let Some(master) = master_channel(group) else {
                return Ok(());
            };
            if !channel_is_valid(record, group, master) {
                return Ok(());
            }
            let timestamp = decode_physical(record, master)?;
            if timestamp.is_finite() && timestamp >= 0.0 {
                range = Some(range.map_or((timestamp, timestamp), |(minimum, maximum)| {
                    (minimum.min(timestamp), maximum.max(timestamp))
                }));
            }
            if timestamp.is_finite() && !populated.contains(&(data_group_index, group_index)) {
                populated.push((data_group_index, group_index));
            }
            Ok(())
        })?;
    }
    Ok(NativeScan { range, populated })
}

pub(super) fn duration_ns(seconds: f64) -> Result<u64, Mf4Error> {
    seconds_to_ns(seconds)
}

enum Record<'a> {
    /// A fixed-length record and its zero-based index within its channel group.
    Fixed {
        group_index: usize,
        cycle: u64,
        bytes: &'a [u8],
    },
    /// A VLSD channel group record: the value's 32-bit length followed by its bytes.
    Vlsd { group_index: usize, bytes: &'a [u8] },
}

type RecordVisitor<'a> = &'a mut dyn FnMut(Record<'_>) -> Result<(), Mf4Error>;

fn walk_records(
    index: &FileIndex,
    data_group: &DataGroup,
    data: &[u8],
    mut visit: impl FnMut(Record<'_>) -> Result<(), Mf4Error>,
) -> Result<(), Mf4Error> {
    walk_records_dyn(index.unfinalized, data_group, data, &mut visit)
}

/// Walks a data group's records. An unfinalized file's cycle counters are stale and its last
/// record may be cut short, so the records present are read and an incomplete tail is dropped.
fn walk_records_dyn(
    unfinalized: bool,
    data_group: &DataGroup,
    data: &[u8],
    visit: RecordVisitor<'_>,
) -> Result<(), Mf4Error> {
    match data_group.record_id_size {
        0 => {
            if data_group.groups.len() != 1 || data_group.groups[0].is_vlsd() {
                return Err(Mf4Error::InvalidRecord);
            }
            let group = &data_group.groups[0];
            let size = group.record_size().ok_or(Mf4Error::InvalidRecord)?;
            if size == 0 {
                return Ok(());
            }
            let available = data.len() / size;
            let count = if unfinalized {
                available
            } else {
                group.cycles.min(available)
            };
            if count < group.cycles && !unfinalized {
                return Err(Mf4Error::InvalidRecord);
            }
            for (cycle, record) in data[..count * size].chunks_exact(size).enumerate() {
                visit(Record::Fixed {
                    group_index: 0,
                    cycle: cycle as u64,
                    bytes: record,
                })?;
            }
        }
        id_size @ (1 | 2 | 4 | 8) => {
            let id_size = usize::from(id_size);
            let mut cycles = vec![0u64; data_group.groups.len()];
            let mut position = 0;
            while position < data.len() {
                let Some(id_bytes) = data.get(position..position + id_size) else {
                    return truncated_tail(unfinalized);
                };
                let record_id = id_bytes
                    .iter()
                    .enumerate()
                    .fold(0u64, |value, (index, byte)| {
                        value | (u64::from(*byte) << (index * 8))
                    });
                position += id_size;
                let (group_index, group) = data_group
                    .groups
                    .iter()
                    .enumerate()
                    .find(|(_, group)| group.record_id == record_id)
                    .ok_or(Mf4Error::InvalidRecord)?;
                let size = if group.is_vlsd() {
                    let Some(length) = data.get(position..position + 4) else {
                        return truncated_tail(unfinalized);
                    };
                    usize::try_from(u32::from_le_bytes(length.try_into().expect("four bytes")))
                        .ok()
                        .and_then(|length| length.checked_add(4))
                        .ok_or(Mf4Error::InvalidRecord)?
                } else {
                    group.record_size().ok_or(Mf4Error::InvalidRecord)?
                };
                let Some(bytes) = position
                    .checked_add(size)
                    .and_then(|end| data.get(position..end))
                else {
                    return truncated_tail(unfinalized);
                };
                if group.is_vlsd() {
                    visit(Record::Vlsd { group_index, bytes })?;
                } else {
                    visit(Record::Fixed {
                        group_index,
                        cycle: cycles[group_index],
                        bytes,
                    })?;
                    cycles[group_index] += 1;
                }
                position += size;
            }
        }
        size => return Err(Mf4Error::UnsupportedRecordIdSize(size)),
    }
    Ok(())
}

fn truncated_tail(unfinalized: bool) -> Result<(), Mf4Error> {
    if unfinalized {
        Ok(())
    } else {
        Err(Mf4Error::InvalidRecord)
    }
}

#[derive(Clone)]
struct RawPlan {
    kind: FrameKind,
    time: Channel,
    id: Channel,
    ide: Option<Channel>,
    dlc: Channel,
    data_length: Option<Channel>,
    data_bytes: Option<Channel>,
    edl: Option<Channel>,
    bus: Option<Channel>,
    direction: Option<Channel>,
}

fn raw_plan(group: &ChannelGroup) -> Option<RawPlan> {
    if !group.is_bus_event() && !group.is_can_bus {
        return None;
    }
    let kind = group
        .channels
        .iter()
        .find_map(|channel| match channel.name.as_str() {
            "CAN_DataFrame" => Some(FrameKind::Data),
            "CAN_RemoteFrame" => Some(FrameKind::Remote),
            "CAN_ErrorFrame" => Some(FrameKind::Error),
            _ => None,
        })?;
    let prefix = match kind {
        FrameKind::Data => "CAN_DataFrame.",
        FrameKind::Remote => "CAN_RemoteFrame.",
        FrameKind::Error => "CAN_ErrorFrame.",
        FrameKind::Unknown => return None,
    };
    let member = |name: &str| {
        group
            .channels
            .iter()
            .find(|channel| channel.name == format!("{prefix}{name}"))
            .cloned()
    };
    Some(RawPlan {
        kind,
        time: master_channel(group)?.clone(),
        id: member("ID")?,
        ide: member("IDE"),
        dlc: member("DLC")?,
        data_length: member("DataLength"),
        data_bytes: member("DataBytes"),
        edl: member("EDL"),
        bus: member("BusChannel"),
        direction: member("Dir"),
    })
}

fn append_raw_frame(
    trace: &mut Trace,
    group: &ChannelGroup,
    plan: &RawPlan,
    signal_data: &SignalData,
    cycle: u64,
    record: &[u8],
) -> Result<(), Mf4Error> {
    if !channel_is_valid(record, group, &plan.time) {
        return Ok(());
    }
    let timestamp_ns = seconds_to_ns(decode_physical(record, &plan.time)?)?;
    let raw_id = decode_raw(record, &plan.id)?;
    let id_value = u32::try_from(raw_id & 0x1fff_ffff).map_err(|_| Mf4Error::InvalidCanId)?;
    let field = |channel: &Option<Channel>| -> Result<Option<u64>, Mf4Error> {
        channel
            .as_ref()
            .map(|channel| decode_field(record, channel, cycle))
            .transpose()
            .map(Option::flatten)
    };
    let is_extended = field(&plan.ide)?.map_or(id_value > 0x7ff, |value| value != 0);
    let id = if is_extended {
        CanId::extended(id_value)
    } else {
        CanId::standard(id_value)
    };
    // Error frames can carry a partly received identifier, which nothing reads.
    let id = match plan.kind {
        FrameKind::Error => id.ok(),
        _ => Some(id.map_err(|_| Mf4Error::InvalidCanId)?),
    };
    let dlc = decode_raw(record, &plan.dlc)?.min(u64::from(u8::MAX)) as u8;
    let data_length = if matches!(plan.kind, FrameKind::Data | FrameKind::Error) {
        field(&plan.data_length)?
    } else {
        None
    };
    let explicit_edl = field(&plan.edl)?;
    let metadata = |channel: &Option<Channel>| -> Result<Option<u64>, Mf4Error> {
        field(
            &channel
                .clone()
                .filter(|channel| channel_is_valid(record, group, channel)),
        )
    };
    let source = crate::trace::RawSource {
        channel: metadata(&plan.bus)?
            .map(u16::try_from)
            .transpose()
            .map_err(|_| Mf4Error::InvalidRecord)?
            .and_then(std::num::NonZeroU16::new),
        direction: metadata(&plan.direction)?.map_or(
            crate::trace::Direction::Unknown,
            crate::trace::Direction::from_bit,
        ),
    };
    let mut frame = Frame {
        source,
        timestamp_ns,
        kind: plan.kind,
        id,
        dlc,
        is_fd: frame_is_fd(plan.kind, explicit_edl, dlc, data_length),
        ..Frame::default()
    };

    if matches!(plan.kind, FrameKind::Data | FrameKind::Error) {
        let payload_len = payload_length(data_length, dlc, frame.is_fd)?;
        if payload_len > 0 {
            let channel = plan.data_bytes.as_ref().ok_or(Mf4Error::InvalidRecord)?;
            let Some(payload) = decode_bytes(record, channel, signal_data, payload_len)? else {
                return Ok(());
            };
            frame.payload_offset = u32::try_from(trace.payloads.len())
                .map_err(|_| Mf4Error::PayloadStorageTooLarge)?;
            frame.payload_len = payload_len as u8;
            trace.payloads.extend_from_slice(payload);
        }
    }

    if plan.kind == FrameKind::Data {
        trace.data_frame_count += 1;
        trace.last_data_timestamp_ns = Some(
            trace
                .last_data_timestamp_ns
                .map_or(timestamp_ns, |previous| previous.max(timestamp_ns)),
        );
    }
    trace.frames.push(frame);
    Ok(())
}

fn frame_is_fd(
    kind: FrameKind,
    explicit_edl: Option<u64>,
    dlc: u8,
    data_length: Option<u64>,
) -> bool {
    explicit_edl.map_or_else(
        || kind == FrameKind::Data && (dlc > 8 || data_length.is_some_and(|length| length > 8)),
        |edl| edl != 0,
    )
}

fn payload_length(explicit: Option<u64>, dlc: u8, is_fd: bool) -> Result<usize, Mf4Error> {
    if let Some(length) = explicit {
        return Ok(length.min(64) as usize);
    }
    if is_fd {
        return fd_payload_length_from_dlc(dlc)
            .map(usize::from)
            .map_err(|_| Mf4Error::InvalidRecord);
    }
    Ok(usize::from(dlc.min(8)))
}

fn master_channel(group: &ChannelGroup) -> Option<&Channel> {
    group
        .channels
        .iter()
        .find(|channel| channel.channel_type == 2 && channel.sync_type == 1 && channel.is_numeric())
}

fn channel_is_valid(record: &[u8], group: &ChannelGroup, channel: &Channel) -> bool {
    if channel.flags & 0x01 != 0 {
        return false;
    }
    if channel.flags & 0x02 == 0 {
        return true;
    }
    let byte_index = group.sample_size + (channel.invalidation_bit >> 3) as usize;
    let bit_index = channel.invalidation_bit & 0x07;
    record
        .get(byte_index)
        .is_none_or(|byte| byte & (1 << bit_index) == 0)
}

fn decode_physical(record: &[u8], channel: &Channel) -> Result<f64, Mf4Error> {
    let raw = match channel.data_type {
        0 | 1 => decode_raw(record, channel)? as f64,
        2 | 3 => decode_signed(record, channel)? as f64,
        4 | 5 => decode_float(record, channel)?,
        _ => return Err(Mf4Error::UnsupportedChannel(channel.name.clone())),
    };
    channel
        .conversion
        .apply(raw)
        .ok_or_else(|| Mf4Error::UnsupportedChannel(channel.name.clone()))
}

fn decode_raw(record: &[u8], channel: &Channel) -> Result<u64, Mf4Error> {
    let bytes = numeric_bytes(record, channel)?;
    let raw = if matches!(channel.data_type, 0 | 2 | 4) {
        bytes
            .iter()
            .rev()
            .fold(0u64, |value, byte| (value << 8) | u64::from(*byte))
    } else {
        bytes
            .iter()
            .fold(0u64, |value, byte| (value << 8) | u64::from(*byte))
    };
    let shifted = raw >> channel.bit_offset;
    let mask = if channel.bit_count == 64 {
        u64::MAX
    } else {
        (1u64 << channel.bit_count) - 1
    };
    Ok(shifted & mask)
}

fn decode_signed(record: &[u8], channel: &Channel) -> Result<i64, Mf4Error> {
    let unsigned = decode_raw(record, channel)?;
    let sign = 1u64 << (channel.bit_count - 1);
    if unsigned & sign == 0 {
        return Ok(unsigned as i64);
    }
    let mask = if channel.bit_count == 64 {
        u64::MAX
    } else {
        (1u64 << channel.bit_count) - 1
    };
    Ok((unsigned as i64) | !(mask as i64))
}

fn decode_float(record: &[u8], channel: &Channel) -> Result<f64, Mf4Error> {
    let raw = decode_raw(record, channel)?;
    match channel.bit_count {
        32 => Ok(f32::from_bits(raw as u32) as f64),
        64 => Ok(f64::from_bits(raw)),
        _ => Err(Mf4Error::UnsupportedChannel(channel.name.clone())),
    }
}

fn numeric_bytes<'a>(record: &'a [u8], channel: &Channel) -> Result<&'a [u8], Mf4Error> {
    let size = (usize::from(channel.bit_offset) + channel.bit_count as usize).div_ceil(8);
    let start = channel.byte_offset as usize;
    record
        .get(start..start.saturating_add(size))
        .ok_or(Mf4Error::InvalidRecord)
}

/// The integer value of a frame field. A field with a supported conversion reads its physical
/// value: loggers that split groups by bus and frame type store the bus, IDE and direction as
/// virtual channels, whose raw value is the record index and whose conversion gives the constant.
/// A virtual field without a usable conversion is unavailable.
fn decode_field(record: &[u8], channel: &Channel, cycle: u64) -> Result<Option<u64>, Mf4Error> {
    let is_virtual = channel.channel_type == VIRTUAL_DATA_CHANNEL;
    let raw = if is_virtual {
        cycle
    } else {
        decode_raw(record, channel)?
    };
    if channel.conversion.is_identity() {
        return Ok(Some(raw));
    }
    if !channel.conversion.is_supported() {
        return Ok((!is_virtual).then_some(raw));
    }
    Ok(channel
        .conversion
        .apply(raw as f64)
        .map(f64::round)
        .filter(|value| *value >= 0.0 && *value <= u64::MAX as f64)
        .map(|value| value as u64))
}

/// The payload bytes, or `None` when an unfinalized file ends before they were written.
fn decode_bytes<'a>(
    record: &'a [u8],
    channel: &Channel,
    signal_data: &'a SignalData,
    length: usize,
) -> Result<Option<&'a [u8]>, Mf4Error> {
    let unsupported = || Mf4Error::UnsupportedChannel(channel.name.clone());
    if channel.data_type != 10 || channel.bit_offset != 0 {
        return Err(unsupported());
    }
    let start = channel.byte_offset as usize;
    match channel.channel_type {
        0 => {
            if length > channel.bit_count as usize / 8 {
                return Err(unsupported());
            }
            record
                .get(start..start.saturating_add(length))
                .map(Some)
                .ok_or(Mf4Error::InvalidRecord)
        }
        // The record holds the value's offset into the channel's signal data, as a little-endian
        // unsigned integer of `bit_count` bits whatever the value's data type.
        VLSD_CHANNEL => {
            if signal_data.position(channel.data_link).is_none()
                || channel.bit_count == 0
                || channel.bit_count > 64
                || !channel.bit_count.is_multiple_of(8)
            {
                return Err(unsupported());
            }
            let offset_bytes = (channel.bit_count / 8) as usize;
            let offset = record
                .get(start..start.saturating_add(offset_bytes))
                .ok_or(Mf4Error::InvalidRecord)?
                .iter()
                .rev()
                .fold(0u64, |value, byte| (value << 8) | u64::from(*byte));
            let Some(value) = signal_data.value(channel, offset)? else {
                return Ok(None);
            };
            value.get(..length).map(Some).ok_or(Mf4Error::InvalidRecord)
        }
        _ => Err(unsupported()),
    }
}

fn seconds_to_ns(seconds: f64) -> Result<u64, Mf4Error> {
    if !seconds.is_finite() || seconds < 0.0 {
        return Err(Mf4Error::InvalidTimestamp);
    }
    let value = (seconds * 1_000_000_000.0).round();
    if value > u64::MAX as f64 {
        return Err(Mf4Error::InvalidTimestamp);
    }
    Ok(value as u64)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn preserves_raw_sources_and_missing_or_invalid_metadata() {
        use crate::trace::Direction;
        for prefix in ["CAN_DataFrame", "CAN_RemoteFrame", "CAN_ErrorFrame"] {
            let channel = |name: &str, offset, bits, data_type| Channel {
                address: 0,
                name: format!("{prefix}.{name}"),
                channel_type: 0,
                sync_type: 0,
                data_type,
                bit_offset: 0,
                byte_offset: offset,
                bit_count: bits,
                flags: 0,
                invalidation_bit: 0,
                data_link: 0,
                conversion: Default::default(),
                unit: String::new(),
            };
            let mut time = channel("time", 0, 64, 4);
            time.channel_type = 2;
            time.sync_type = 1;
            let mut composite = channel("", 0, 0, 10);
            composite.name = prefix.to_owned();
            let mut group = ChannelGroup {
                address: 0,
                name: String::new(),
                record_id: 0,
                cycles: 1,
                flags: 2,
                sample_size: 17,
                invalidation_size: 1,
                is_can_bus: true,
                channels: vec![
                    time,
                    composite,
                    channel("BusChannel", 8, 16, 0),
                    channel("ID", 10, 32, 0),
                    channel("DLC", 14, 8, 0),
                    channel("Dir", 15, 8, 0),
                    channel("DataBytes", 16, 8, 10),
                ],
            };
            let mut record = [0_u8; 18];
            record[..8].copy_from_slice(&0.001_f64.to_le_bytes());
            record[8..10].copy_from_slice(&65534_u16.to_le_bytes());
            record[10..14].copy_from_slice(&291_u32.to_le_bytes());
            record[14..17].copy_from_slice(&[1, 1, 85]);
            let parse = |group: &ChannelGroup, record: &[u8]| {
                let mut trace = Trace::default();
                let plan = raw_plan(group).unwrap();
                append_raw_frame(&mut trace, group, &plan, &SignalData::default(), 0, record)
                    .unwrap();
                trace.frames[0].source
            };
            let source = parse(&group, &record);
            assert_eq!(source.channel.map(|value| value.get()), Some(65534));
            assert_eq!(source.direction, Direction::Tx);
            record[15] = 0;
            assert_eq!(parse(&group, &record).direction, Direction::Rx);
            record[15] = 2;
            assert_eq!(parse(&group, &record).direction, Direction::Unknown);
            for channel in &mut group.channels {
                if channel.name.ends_with(".BusChannel") || channel.name.ends_with(".Dir") {
                    channel.flags = 2;
                }
            }
            record[17] = 1;
            assert_eq!(parse(&group, &record), crate::trace::RawSource::default());
            group.channels.retain(|channel| {
                !channel.name.ends_with(".BusChannel") && !channel.name.ends_with(".Dir")
            });
            assert_eq!(parse(&group, &record), crate::trace::RawSource::default());

            // A standard identifier above 0x7ff is only tolerated on an error frame.
            record[10..14].copy_from_slice(&0x800_u32.to_le_bytes());
            group.channels.push(channel("IDE", 15, 1, 0));
            record[15] = 0;
            let mut trace = Trace::default();
            let appended = append_raw_frame(
                &mut trace,
                &group,
                &raw_plan(&group).unwrap(),
                &SignalData::default(),
                0,
                &record,
            );
            if prefix == "CAN_ErrorFrame" {
                appended.unwrap();
                assert_eq!(trace.frames[0].id, None);
            } else {
                assert!(matches!(appended, Err(Mf4Error::InvalidCanId)));
            }

            // A variable-length payload channel without signal data cannot be read.
            record[10..14].copy_from_slice(&291_u32.to_le_bytes());
            for channel in &mut group.channels {
                if channel.name.ends_with(".DataBytes") {
                    channel.channel_type = 1;
                }
            }
            let appended = append_raw_frame(
                &mut Trace::default(),
                &group,
                &raw_plan(&group).unwrap(),
                &SignalData::default(),
                0,
                &record,
            );
            assert_eq!(
                matches!(appended, Err(Mf4Error::UnsupportedChannel(_))),
                prefix != "CAN_RemoteFrame"
            );
        }
    }

    #[test]
    fn reads_virtual_fields_converted_lengths_and_vlsd_payloads() {
        use super::super::block::Conversion;
        let channel = |name: &str, channel_type, offset, bits, data_type, conversion| Channel {
            address: 0,
            name: format!("CAN_DataFrame.{name}"),
            channel_type,
            sync_type: 0,
            data_type,
            bit_offset: 0,
            byte_offset: offset,
            bit_count: bits,
            flags: 0,
            invalidation_bit: 0,
            data_link: 0,
            conversion,
            unit: String::new(),
        };
        let constant = |value| Conversion::new(1, vec![value, 0.0]);
        let mut time = channel("", 2, 0, 8, 0, Conversion::default());
        time.sync_type = 1;
        let mut composite = channel("", 0, 0, 0, 10, Conversion::default());
        composite.name = "CAN_DataFrame".to_owned();
        let dlc_table = (0..16)
            .flat_map(|dlc| {
                [
                    f64::from(dlc),
                    [0, 1, 2, 3, 4, 5, 6, 7, 8, 12, 16, 20, 24, 32, 48, 64][dlc as usize] as f64,
                ]
            })
            .collect();
        let mut data_bytes = channel("DataBytes", VLSD_CHANNEL, 5, 64, 10, Conversion::default());
        data_bytes.data_link = 77;
        let mut group = ChannelGroup {
            address: 0,
            name: String::new(),
            record_id: 0,
            cycles: 0,
            flags: 2,
            sample_size: 13,
            invalidation_size: 0,
            is_can_bus: true,
            channels: vec![
                time,
                composite,
                channel("BusChannel", VIRTUAL_DATA_CHANNEL, 0, 0, 0, constant(3.0)),
                channel("IDE", VIRTUAL_DATA_CHANNEL, 0, 0, 0, constant(1.0)),
                channel("Dir", VIRTUAL_DATA_CHANNEL, 0, 0, 0, constant(1.0)),
                channel("EDL", VIRTUAL_DATA_CHANNEL, 0, 0, 0, constant(1.0)),
                channel("ID", 0, 1, 24, 0, Conversion::default()),
                channel("DLC", 0, 4, 4, 0, Conversion::default()),
                channel("DataLength", 0, 4, 4, 0, Conversion::new(5, dlc_table)),
                data_bytes,
            ],
        };
        let mut stream = Vec::new();
        stream.extend_from_slice(&[0; 4]);
        stream.extend_from_slice(&32_u32.to_le_bytes());
        stream.extend((0..32).map(|byte| byte as u8));
        let signal_data = SignalData {
            streams: vec![(77, stream)],
            unfinalized: false,
        };
        let mut record = [0_u8; 13];
        record[1..4].copy_from_slice(&[0x10, 0x00, 0xff]);
        record[4] = 13;
        record[5..13].copy_from_slice(&4_u64.to_le_bytes());

        let mut trace = Trace::default();
        let plan = raw_plan(&group).unwrap();
        append_raw_frame(&mut trace, &group, &plan, &signal_data, 5, &record).unwrap();
        let frame = &trace.frames[0];
        assert_eq!(frame.id, CanId::extended(0x00ff_0010).ok());
        assert!(frame.is_fd);
        assert_eq!(frame.source.channel.map(|channel| channel.get()), Some(3));
        assert_eq!(frame.source.direction, crate::trace::Direction::Tx);
        assert_eq!(trace.payload(frame).unwrap(), (0..32).collect::<Vec<u8>>());

        // A virtual field takes the record index through its conversion; without a usable
        // conversion it is unavailable.
        group.channels[2].conversion = Conversion::new(1, vec![0.0, 1.0]);
        group.channels[3].conversion = Conversion::new(7, Vec::new());
        let plan = raw_plan(&group).unwrap();
        let mut trace = Trace::default();
        append_raw_frame(&mut trace, &group, &plan, &signal_data, 5, &record).unwrap();
        assert_eq!(
            trace.frames[0].source.channel.map(|channel| channel.get()),
            Some(5)
        );
        assert_eq!(trace.frames[0].id, CanId::extended(0x00ff_0010).ok());
    }

    #[test]
    fn infers_can_fd_from_long_payloads_when_edl_is_absent() {
        assert!(frame_is_fd(FrameKind::Data, None, 9, None));
        assert_eq!(
            payload_length(None, 9, frame_is_fd(FrameKind::Data, None, 9, None)).unwrap(),
            12
        );
        assert!(frame_is_fd(FrameKind::Data, None, 8, Some(12)));
        assert!(!frame_is_fd(FrameKind::Data, None, 8, Some(8)));
        assert!(!frame_is_fd(FrameKind::Remote, None, 9, Some(12)));
    }

    #[test]
    fn treats_an_explicit_edl_as_authoritative() {
        assert!(!frame_is_fd(FrameKind::Data, Some(0), 9, Some(12)));
        assert!(frame_is_fd(FrameKind::Data, Some(1), 8, Some(8)));
    }

    #[test]
    fn derives_payload_length_from_dlc_when_data_length_is_absent() {
        assert_eq!(payload_length(None, 4, false).unwrap(), 4);
        assert_eq!(payload_length(None, 9, true).unwrap(), 12);
        assert_eq!(payload_length(Some(3), 8, false).unwrap(), 3);
        assert!(payload_length(None, 16, true).is_err());
    }
}
