mod error;
mod format;
mod message;
mod multiplex;
mod quotes;
mod signal;
mod source;
mod values;

use std::collections::{HashMap, HashSet};
use std::rc::Rc;

use serde::Serialize;

pub use error::DbcError;
pub use message::Message;
pub(crate) use multiplex::ActivityPlan;
pub use signal::Signal;
pub use source::Diagnostic;
pub use values::{
    SignalValueDescriptions, SignalValueType, ValueDescription, ValueDescriptionRef, ValueTable,
    ValueType,
};

const INDEPENDENT_SIGNAL_MESSAGE_ID: u32 = 0xc000_0000;

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Dbc {
    pub messages: Vec<Message>,

    #[serde(skip)]
    pub warnings: Vec<Diagnostic>,
}

impl Dbc {
    pub fn parse_bytes(bytes: &[u8]) -> Result<Self, DbcError> {
        Self::parse(&source::decode(bytes))
    }

    pub fn parse(text: &str) -> Result<Self, DbcError> {
        let mut messages = Vec::new();
        let mut identities = HashSet::new();
        let mut value_tables = Vec::new();
        let mut pending_values = Vec::new();
        let mut pending_value_types = Vec::new();

        let mut current_signals = Vec::new();
        let mut current_message: Option<Message> = None;

        let mut warnings = Vec::new();
        let mut mux_records = Vec::new();
        let mut format_records = Vec::new();
        for record in source::records(text) {
            let record = record?;
            let line = record.text;
            let mut parse = || -> Result<(), DbcError> {
                if record.keyword == "CM_" {
                    let quote = line.find('"').ok_or(DbcError::InvalidQuotedString)?;
                    let (_, rest) = quotes::parse_quoted(&line[quote..])?;
                    if trim_dbc(rest) != ";" {
                        return Err(DbcError::UnterminatedRecord);
                    }
                }
                match record.keyword {
                    "BO_" => {
                        finish_message(&mut messages, &mut current_message, &mut current_signals);
                        let mut message = Message::parse(line)?;
                        message.position = record.position;
                        if message.dbc_id == INDEPENDENT_SIGNAL_MESSAGE_ID {
                            warnings.push(record.position.warning(
                                "omitted-feature",
                                "BO_",
                                "Standalone signals cannot be plotted.",
                            ));
                        }
                        if message.dbc_id != INDEPENDENT_SIGNAL_MESSAGE_ID
                            && !identities.insert((
                                message.can_id,
                                message.is_extended,
                                message.size_bytes,
                            ))
                        {
                            return Err(DbcError::DuplicateMessageIdentity);
                        }
                        current_message = Some(message);
                    }
                    "VAL_TABLE_" => {
                        let table = ValueTable::parse(line)?;
                        if value_tables
                            .iter()
                            .any(|other: &ValueTable| other.name == table.name)
                        {
                            return Err(DbcError::InvalidValueTableLine);
                        }
                        value_tables.push(table);
                    }
                    // Environment variables are not plotted, so their labels are ignored like
                    // the EV_ records that declare them.
                    "VAL_" if names_environment_variable(line) => {
                        warnings.push(record.position.warning(
                            "unsupported-record",
                            "VAL_",
                            "Record is not used by the viewer.",
                        ));
                    }
                    "VAL_" => pending_values
                        .push((SignalValueDescriptions::parse(line)?, record.position)),
                    "SIG_VALTYPE_" => {
                        pending_value_types.push((SignalValueType::parse(line)?, record.position))
                    }
                    "SG_" => {
                        current_message
                            .as_ref()
                            .ok_or(DbcError::SignalWithoutMessage)?;
                        let mut signal = Signal::parse(line)?;
                        signal.position = record.position;
                        if current_signals
                            .iter()
                            .any(|other: &Signal| other.name == signal.name)
                        {
                            return Err(DbcError::InvalidSignalLine);
                        }
                        current_signals.push(signal);
                    }
                    "SGTYPE_" | "SGTYPE_VAL_" | "SIG_TYPE_REF_" | "SIGTYPE_VALTYPE_"
                    | "BA_DEF_SGTYPE_" | "BA_SGTYPE_" => {
                        return Err(DbcError::UnsupportedSignalType);
                    }
                    "SG_MUL_VAL_" => mux_records.push(record),
                    "BA_" | "BA_DEF_" | "BA_DEF_DEF_" => format_records.push(record),
                    "VERSION" | "NS_" | "BS_" | "BU_" => {}
                    _ => warnings.push(record.position.warning(
                        "unsupported-record",
                        record.keyword,
                        "Record is not used by the viewer.",
                    )),
                }
                Ok(())
            };
            parse().map_err(|error| record.position.error(record.keyword, error))?;
        }

        finish_message(&mut messages, &mut current_message, &mut current_signals);

        // VAL_ and SIG_VALTYPE_ reference the original DBC ID without a length.
        // A repeated ID can be legal for frames but ambiguous for these records.
        drop(identities);
        let mut by_id = HashMap::new();
        if !pending_values.is_empty() || !pending_value_types.is_empty() {
            for message in &mut messages {
                by_id
                    .entry(message.dbc_id)
                    .and_modify(|target| *target = None)
                    .or_insert(Some(message));
            }
        }
        for (pending, position) in pending_values {
            let target = match by_id.get_mut(&pending.message_id) {
                Some(None) => {
                    return Err(position.error("VAL_", DbcError::InvalidValueDescriptionLine));
                }
                entry => entry.and_then(Option::as_deref_mut),
            };
            if let Err(message) = attach_value_descriptions(target, &value_tables, pending) {
                warnings.push(position.warning("dangling-reference", "VAL_", message));
            }
        }
        for (pending, position) in pending_value_types {
            let target = match by_id.get_mut(&pending.message_id) {
                Some(None) => {
                    return Err(
                        position.error("SIG_VALTYPE_", DbcError::InvalidSignalValueTypeLine)
                    );
                }
                entry => entry.and_then(Option::as_deref_mut),
            };
            if let Err(message) = attach_value_type(target, pending) {
                warnings.push(position.warning("dangling-reference", "SIG_VALTYPE_", message));
            }
        }
        drop(by_id);
        messages.retain(|message| message.dbc_id != INDEPENDENT_SIGNAL_MESSAGE_ID);
        for message in &messages {
            for signal in &message.signals {
                if signal.value_type != ValueType::Integer || signal.bit_length <= 64 {
                    signal
                        .validate_layout(message.size_bytes)
                        .map_err(|error| signal.position.error("SG_", error))?;
                }
            }
        }
        multiplex::resolve(&mut messages, &mux_records)?;
        format::resolve(&mut messages, &format_records, &mut warnings)?;
        for message in &mut messages {
            let supported: Vec<bool> = message
                .signals
                .iter()
                .map(|signal| multiplex::has_supported_width(message, signal))
                .collect();
            let decode_error = message.raw_frame_decode_error();
            for (signal, supported) in message.signals.iter_mut().zip(supported) {
                signal.in_catalog = supported;
                if !supported {
                    warnings.push(signal.position.warning(
                        "omitted-feature",
                        "SG_",
                        "Signal or multiplex selector exceeds 64 bits.",
                    ));
                } else if let Some(reason) = decode_error {
                    warnings.push(signal.position.warning("omitted-feature", "SG_", reason));
                }
            }
        }
        warnings.sort_by_key(|warning| (warning.line, warning.column));

        Ok(Self { messages, warnings })
    }

    pub fn find_signal(
        &self,
        can_id: u32,
        is_extended: bool,
        size_bytes: u16,
        signal_name: &str,
    ) -> Option<(&Message, &Signal)> {
        self.messages.iter().find_map(|message| {
            (message.can_id == can_id
                && message.is_extended == is_extended
                && message.size_bytes == size_bytes)
                .then(|| {
                    message
                        .signals
                        .iter()
                        .find(|signal| signal.name == signal_name)
                        .map(|signal| (message, signal))
                })
                .flatten()
        })
    }
}

fn finish_message(
    messages: &mut Vec<Message>,
    current_message: &mut Option<Message>,
    current_signals: &mut Vec<Signal>,
) {
    if let Some(mut message) = current_message.take() {
        message.signals = std::mem::take(current_signals);
        messages.push(message);
    }
}

/// `VAL_` labels a signal by numeric message ID, or an environment variable by name.
fn names_environment_variable(line: &str) -> bool {
    trim_dbc(line)
        .strip_prefix("VAL_")
        .and_then(|rest| trim_dbc(rest).bytes().next())
        .is_some_and(|byte| byte.is_ascii_alphabetic() || byte == b'_')
}

fn attach_value_descriptions(
    target: Option<&mut Message>,
    value_tables: &[ValueTable],
    pending: SignalValueDescriptions,
) -> Result<(), &'static str> {
    let signal = attachment_signal(
        target,
        &pending.signal_name,
        (
            "Value labels reference an unknown message.",
            "Value labels reference an unknown signal.",
        ),
    )?;
    signal.value_descriptions = Some(match pending.value_descriptions {
        ValueDescriptionRef::InlineValues(descriptions) => descriptions,
        ValueDescriptionRef::TableName(name) => {
            let table = value_tables
                .iter()
                .find(|table| table.name == name)
                .ok_or("Value labels unavailable: table not found.")?;
            Rc::clone(&table.values)
        }
    });
    Ok(())
}

fn attach_value_type(
    target: Option<&mut Message>,
    pending: SignalValueType,
) -> Result<(), &'static str> {
    attachment_signal(
        target,
        &pending.signal_name,
        (
            "Numeric type references an unknown message.",
            "Numeric type references an unknown signal.",
        ),
    )?
    .value_type = pending.value_type;
    Ok(())
}

fn attachment_signal<'a>(
    target: Option<&'a mut Message>,
    name: &str,
    errors: (&'static str, &'static str),
) -> Result<&'a mut Signal, &'static str> {
    target
        .ok_or(errors.0)?
        .signals
        .iter_mut()
        .find(|signal| signal.name == name)
        .ok_or(errors.1)
}

pub(crate) fn trim_dbc(text: &str) -> &str {
    text.trim_matches(|character| matches!(character, ' ' | '\t' | '\r' | '\n'))
}

pub(crate) fn find_dbc_whitespace(text: &str) -> Option<usize> {
    text.as_bytes()
        .iter()
        .position(|byte| is_dbc_whitespace(*byte))
}

pub(crate) const fn is_dbc_whitespace(byte: u8) -> bool {
    matches!(byte, b' ' | b'\t' | b'\r' | b'\n')
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ignored_records_cannot_swallow_value_types_or_named_signal_types() {
        let body = "BO_ 1 M: 4 ECU\n SG_ X : 0|32@1+ (1,0) [0|255] \"\" ECU\n";
        for record in [
            "SIG_VALTYPE_ 1 X : 1;",
            "VAL_ 1 X 0 \"Off\";",
            "VAL_TABLE_ State 0 \"Off\";",
        ] {
            for separator in ["\n", " "] {
                assert!(Dbc::parse(&format!("{body}CM_ \"comment\"{separator}{record}")).is_err());
            }
        }
        let typed = Dbc::parse(&format!("{body}SIG_VALTYPE_ 1 X : 1;")).unwrap();
        assert_eq!(typed.messages[0].signals[0].value_type, ValueType::Float32);
        let error = Dbc::parse(&format!("{body}SIG_TYPE_REF_ 1 X : Custom;"))
            .unwrap_err()
            .to_string();
        assert!(error.contains("3:1: SIG_TYPE_REF_"));
        assert!(error.contains("named signal types"));
    }

    #[test]
    fn environment_variable_value_labels_warn_without_rejecting_the_file() {
        let dbc = Dbc::parse(
            "BO_ 1 M: 1 ECU\n SG_ X : 0|8@1+ (1,0) [0|255] \"\" ECU\n\
             EV_ Ignition: 0 [0|1] \"\" 0 1 DUMMY_NODE_VECTOR0 Vector__XXX;\n\
             VAL_ Ignition 0 \"Off\" 1 \"On\" ;\n\
             VAL_ 1 X 0 \"Off\";",
        )
        .unwrap();
        assert_eq!(
            dbc.warnings
                .iter()
                .map(|w| (w.category, w.keyword, w.line))
                .collect::<Vec<_>>(),
            vec![
                ("unsupported-record", "EV_", 3),
                ("unsupported-record", "VAL_", 4),
            ]
        );
        assert_eq!(
            dbc.messages[0].signals[0]
                .value_descriptions
                .as_deref()
                .unwrap()[0]
                .label,
            "Off"
        );
        assert!(Dbc::parse("VAL_ -1 X 0 \"Off\";").is_err());
    }

    #[test]
    fn multiline_values_preserve_quoted_whitespace() {
        let dbc = Dbc::parse(
            "BO_ 1 M: 4 ECU\n SG_ X : 0|32@1+ (1,0) [0|255] \"\" ECU\n\
             VAL_TABLE_\n States\n 0\n \"Off\r\n\tline\"\n 1 \"On\";\n\
             VAL_\n 1\n X\n States;\n\
             SIG_VALTYPE_\n 1\n X\n :\n 1;",
        )
        .unwrap();
        let signal = &dbc.messages[0].signals[0];
        assert_eq!(signal.value_type, ValueType::Float32);
        assert_eq!(
            signal.value_descriptions.as_deref().unwrap()[0].label,
            "Off\r\n\tline"
        );
    }

    #[test]
    fn positions_count_unicode_scalars_and_legacy_undefined_bytes_are_explicit() {
        let dbc = Dbc::parse("CM_ \"😀\";  VAL_ 1 X 0 \"Off\";").unwrap();
        assert_eq!((dbc.warnings[1].line, dbc.warnings[1].column), (1, 11));
        let mut bytes = b"BO_ 1 M: 1 ECU\n SG_ X : 0|8@1+ (1,0) [0|255] \"".to_vec();
        bytes.extend_from_slice(&[0x81, 0x8d, 0x8f, 0x90, 0x9d]);
        bytes.extend_from_slice(b"\" ECU");
        assert_eq!(
            Dbc::parse_bytes(&bytes).unwrap().messages[0].signals[0].unit,
            "\u{fffd}".repeat(5)
        );
    }

    #[test]
    fn decodes_utf8_bom_and_windows1252_identically() {
        let utf8 =
            Dbc::parse_bytes(include_bytes!("../../tests/fixtures/encoding-utf8-bom.dbc")).unwrap();
        let legacy = Dbc::parse_bytes(include_bytes!(
            "../../tests/fixtures/encoding-windows1252.dbc"
        ))
        .unwrap();
        assert_eq!(utf8, legacy);
        assert_eq!(utf8.messages[0].signals[0].unit, "°C € – ™");
        assert_eq!(
            utf8.messages[0].signals[0]
                .value_descriptions
                .as_deref()
                .unwrap()[0]
                .label,
            "Arrêt"
        );
        assert!(utf8.warnings.is_empty());
    }

    #[test]
    fn warns_at_record_positions_and_does_not_parse_comment_contents() {
        let dbc = Dbc::parse(include_str!("../../tests/fixtures/diagnostics.dbc")).unwrap();
        assert_eq!(dbc.messages.len(), 1);
        assert_eq!(dbc.messages[0].signals.len(), 1);
        assert_eq!(
            dbc.messages[0].signals[0]
                .value_descriptions
                .as_deref()
                .unwrap()[1]
                .label,
            "On"
        );
        let positions: Vec<_> = dbc
            .warnings
            .iter()
            .map(|w| (w.category, w.keyword, w.line, w.column))
            .collect();
        assert_eq!(
            positions,
            vec![
                ("dangling-reference", "VAL_", 8, 3),
                ("dangling-reference", "VAL_", 9, 2),
                ("dangling-reference", "VAL_", 10, 1),
                ("dangling-reference", "SIG_VALTYPE_", 11, 1),
                ("unsupported-record", "CM_", 12, 1),
            ]
        );
        assert_eq!(
            dbc.warnings
                .iter()
                .take(3)
                .map(|w| w.message)
                .collect::<Vec<_>>(),
            vec![
                "Value labels reference an unknown message.",
                "Value labels reference an unknown signal.",
                "Value labels unavailable: table not found.",
            ]
        );
        assert!(dbc.warnings.iter().all(|warning| {
            !warning.message.contains("private")
                && !warning.keyword.contains("private")
                && !warning.category.contains("private")
        }));
        assert_eq!(
            dbc.warnings[3].message,
            "Numeric type references an unknown message."
        );
    }

    #[test]
    fn long_message_warnings_explain_the_decoding_limit() {
        for (size, protocol, expected) in [
            (65, "", "Message exceeds 64 bytes."),
            (
                9,
                "BA_ \"ProtocolType\" \"J1939\";",
                "J1939 transport decoding is not supported.",
            ),
        ] {
            let dbc = Dbc::parse(&format!(
                "BO_ 2566834942 Long: {size} ECU\n SG_ Value : 0|8@1+ (1,0) [0|255] \"\" ECU\n{protocol}"
            )).unwrap();
            assert_eq!(dbc.warnings.len(), 1);
            let warning = &dbc.warnings[0];
            assert_eq!(
                (warning.line, warning.column, warning.keyword),
                (2, 2, "SG_")
            );
            assert_eq!(warning.message, expected);
            let message = &dbc.messages[0];
            assert!(!message.raw_frame_decodable);
            assert!(
                message
                    .signals
                    .iter()
                    .any(|signal| signal.in_catalog && signal.name == "Value")
            );
        }
    }

    #[test]
    fn rejects_a_second_message_with_the_same_can_id_extension_and_length() {
        const EXTENDED_FLAG: u32 = 0x8000_0000;
        let extended_can = EXTENDED_FLAG | 2;
        let j1939 = EXTENDED_FLAG | (1 << 29) | 2;
        for id in [extended_can, j1939] {
            let message = Message::parse(&format!("BO_ {id} Name: 8 ECU")).unwrap();
            assert_eq!(
                (message.can_id, message.is_extended, message.size_bytes),
                (2, true, 8)
            );
        }

        let error = Dbc::parse(&format!(
            "BO_ {extended_can} ExtendedCan: 8 ECU\n\
             BO_ {j1939} J1939: 8 ECU\n\
             BA_ \"VFrameFormat\" BO_ {extended_can} 1;\n\
             BA_ \"VFrameFormat\" BO_ {j1939} 3;"
        ))
        .unwrap_err()
        .to_string();
        assert_eq!(
            error,
            "DBC input:2:1: BO_: multiple messages with the same CAN ID, extended flag, and payload length"
        );

        let body = "BO_ 2 Standard: 8 ECU\n\
                    BO_ 2147483650 Extended: 8 ECU\n\
                    BO_ 291 Classic: 8 ECU\n\
                    BO_ 291 Fd: 12 ECU";
        for record in [r#"VAL_ 291 State 1 "On";"#, "SIG_VALTYPE_ 291 State : 1;"] {
            let error = Dbc::parse(&format!("{body}\n{record}"))
                .unwrap_err()
                .to_string();
            assert!(error.contains("5:1:"), "{error}");
        }
        let dbc = Dbc::parse(body).unwrap();
        assert_eq!(
            dbc.messages
                .iter()
                .map(|message| (message.can_id, message.is_extended, message.size_bytes))
                .collect::<Vec<_>>(),
            vec![
                (2, false, 8),
                (2, true, 8),
                (291, false, 8),
                (291, false, 12)
            ]
        );
    }

    #[test]
    fn independent_signal_container_does_not_share_extended_id_zero() {
        for text in [
            "BO_ 3221225472 VECTOR__INDEPENDENT_SIG_MSG: 0 Vector__XXX\n\
             BO_ 2147483648 Zero: 0 ECU",
            "BO_ 2147483648 Zero: 0 ECU\n\
             BO_ 3221225472 VECTOR__INDEPENDENT_SIG_MSG: 0 Vector__XXX",
        ] {
            let dbc = Dbc::parse(text).unwrap();
            assert_eq!(dbc.messages.len(), 1);
            assert_eq!(dbc.messages[0].name, "Zero");
            assert_eq!(
                (
                    dbc.messages[0].dbc_id,
                    dbc.messages[0].can_id,
                    dbc.messages[0].is_extended,
                    dbc.messages[0].size_bytes
                ),
                (0x8000_0000, 0, true, 0)
            );
        }

        let error = Dbc::parse("BO_ 2147483648 First: 0 ECU\nBO_ 2147483648 Second: 0 ECU")
            .unwrap_err()
            .to_string();
        assert_eq!(
            error,
            "DBC input:2:1: BO_: multiple messages with the same CAN ID, extended flag, and payload length"
        );
    }

    #[test]
    fn rejects_unsafe_records_with_context_without_echoing_source() {
        for (text, location) in [
            ("BO_ private Bad: 8 ECU", "1:1: BO_"),
            (
                "BO_ 1 Good: 1 ECU\n  SG_ X : 8|8@1+ (1,0) [0|255] \"\" ECU",
                "2:3: SG_",
            ),
            ("BO_ 1 Good: 1 ECU\nVAL_ 1 X 0 \"private", "2:1: VAL_"),
            ("BO_ 1 A: 1 ECU\nBO_ 1 B: 1 ECU", "2:1: BO_"),
        ] {
            let error = Dbc::parse(text).unwrap_err().to_string();
            assert!(error.contains(location), "{error}");
            assert!(!error.contains("private"));
        }
    }

    #[test]
    fn omits_independent_signals_without_rejecting_usable_messages() {
        let dbc = Dbc::parse(
            "BO_ 3221225472 VECTOR__INDEPENDENT_SIG_MSG: 0 Vector__XXX\n\
             SG_ Root M : 0|8@1+ (1,0) [0|255] \"\" Vector__XXX\n\
             SG_ Orphan m1 : 8|8@1+ (1,0) [0|255] \"\" Vector__XXX\n\
             BO_ 42 Status: 1 ECU\n\
             SG_ State : 0|8@1+ (1,0) [0|255] \"\" ECU\n\
             SG_MUL_VAL_ 3221225472 Orphan Root 1-1;",
        )
        .unwrap();
        assert_eq!(dbc.messages.len(), 1);
        assert_eq!(dbc.messages[0].name, "Status");
        assert_eq!(dbc.messages[0].signals[0].name, "State");
        assert_eq!(dbc.warnings.len(), 1);
        let warning = &dbc.warnings[0];
        assert_eq!(warning.category, "omitted-feature");
        assert_eq!(warning.message, "Standalone signals cannot be plotted.");
        assert_eq!(
            (warning.keyword, warning.line, warning.column),
            ("BO_", 1, 1)
        );
    }

    #[test]
    fn omits_wide_integers_after_attaching_value_types() {
        for definition in ["0|65@1+", "0|512@1-", "7|512@0+"] {
            let dbc = Dbc::parse(&format!(
                "BO_ 291 FD: 64 ECU\n\
                 SG_ Raw : {definition} (1,0) [0|0] \"\" DASH\n\
                 SG_ Scalar : 448|64@1+ (1,0) [0|0] \"\" DASH\n\
                 SIG_VALTYPE_ 291 Raw : 0;\n\
                 VAL_ 291 Raw 0 \"Empty\";"
            ))
            .unwrap();
            assert_eq!(dbc.messages[0].signals.len(), 2);
            assert_eq!(
                dbc.messages[0].signals[0]
                    .value_descriptions
                    .as_deref()
                    .unwrap()[0]
                    .label,
                "Empty"
            );
            assert!(!dbc.messages[0].signals[0].in_catalog);
            assert!(dbc.messages[0].signals[1].in_catalog);
            assert_eq!(dbc.messages[0].signals[1].name, "Scalar");
            assert_eq!(dbc.warnings.len(), 1);
            let warning = &dbc.warnings[0];
            assert_eq!(
                (
                    warning.category,
                    warning.keyword,
                    warning.line,
                    warning.column
                ),
                ("omitted-feature", "SG_", 2, 1)
            );
            assert!(dbc.messages[0].signals[0].plan_decode(64).is_err());
        }
    }

    #[test]
    fn wide_integer_omission_preserves_scalar_validation() {
        for (definition, value_type, expected) in [
            ("0|0@1+", 0, "invalid signal bit length: 0"),
            ("0|16@1+", 1, "invalid signal bit length: 16"),
            ("0|32@1+", 2, "invalid signal bit length: 32"),
            ("0|512@1+", 1, "invalid signal bit length: 512"),
            ("0|512@1+", 2, "invalid signal bit length: 512"),
            ("512|8@1+", 0, "signal bit range falls outside its message"),
            ("511|16@0+", 0, "signal bit range falls outside its message"),
        ] {
            let text = format!(
                "BO_ 291 FD: 64 ECU\n\
                 SG_ Raw : 0|512@1+ (1,0) [0|0] \"\" DASH\n\
                 SG_ Invalid : {definition} (1,0) [0|0] \"\" DASH\n\
                 SIG_VALTYPE_ 291 Invalid : {value_type};"
            );
            let error = Dbc::parse(&text).unwrap_err().to_string();
            assert!(error.contains("3:1: SG_"), "{error}");
            assert!(error.contains(expected), "{error}");
        }
    }

    #[test]
    fn wide_selectors_leave_multiplexed_dependents_unavailable() {
        let dbc = Dbc::parse(
            "BO_ 291 FD: 64 ECU\n\
             SG_ Raw M : 0|512@1+ (1,0) [0|0] \"\" DASH\n\
             SG_ Dependent m1M : 8|8@1+ (1,0) [0|255] \"\" DASH\n\
             SG_ Nested m2 : 16|8@1+ (1,0) [0|255] \"\" DASH\n\
             SG_ Scalar : 504|8@1+ (1,0) [0|255] \"\" DASH\n\
             SG_MUL_VAL_ 291 Dependent Raw 1-1;\n\
             SG_MUL_VAL_ 291 Nested Dependent 2-2;",
        )
        .unwrap();
        assert_eq!(
            dbc.messages[0]
                .signals
                .iter()
                .filter(|signal| signal.in_catalog)
                .map(|signal| signal.name.as_str())
                .collect::<Vec<_>>(),
            ["Scalar"]
        );
        assert_eq!(
            dbc.warnings.iter().map(|w| w.category).collect::<Vec<_>>(),
            ["omitted-feature", "omitted-feature", "omitted-feature"]
        );
        let message = &dbc.messages[0];
        assert!(message.signals[0].plan_decode(64).is_err());
        for signal in &message.signals[1..3] {
            assert!(multiplex::ActivityPlan::new(message, signal).is_err());
        }
    }

    #[test]
    fn parses_tab_separated_records() {
        let text = "BO_\t288\tPowertrainStatus:\t8\tAgent\n\tSG_\tvehicle_speed\t:\t0|16@1+\t(0.1,0)\t[0|250]\t\"km/h\"\tDashboard";
        let dbc = Dbc::parse(text).unwrap();

        assert_eq!(dbc.messages.len(), 1);
        assert_eq!(dbc.messages[0].name, "PowertrainStatus");
        assert_eq!(dbc.messages[0].signals.len(), 1);
        assert_eq!(dbc.messages[0].signals[0].name, "vehicle_speed");
    }

    #[test]
    fn attaches_escaped_labels_and_accepts_colonless_float_types() {
        let dbc = Dbc::parse(
            r#"BO_ 100 Example: 9 ECU
 SG_ State : 0|8@1- (1,0) [0|0] "" DASH
 SG_ Temperature : 8|64@1+ (1,0) [0|0] "" DASH
VAL_ 100 State -1 "State \"On\" \\ A" 0 "Off";
SIG_VALTYPE_ 100 Temperature 2;"#,
        )
        .unwrap();
        let signals = &dbc.messages[0].signals;
        let labels = signals[0].value_descriptions.as_deref().unwrap();
        assert_eq!(labels[0].raw_value, -1);
        assert_eq!(labels[0].label, r#"State "On" \ A"#);
        assert_eq!(labels[1].label, "Off");
        assert_eq!(signals[1].value_type, ValueType::Float64);
    }

    #[test]
    fn positions_malformed_value_records() {
        for record in [
            r#"VAL_ 100 State 0 Off;"#,
            r#"VAL_ 100 State 0x1 "Off";"#,
            r#"VAL_ 100 State 9007199254740992 "Too Big";"#,
            r#"VAL_TABLE_ ;"#,
            r#"VAL_TABLE_ State 0 "Off;"#,
            "SIG_VALTYPE_ 100 State : 3;",
        ] {
            let text = format!(
                "BO_ 100 Example: 8 ECU\n SG_ State : 0|8@1- (1,0) [0|0] \"\" DASH\n{record}"
            );
            let error = Dbc::parse(&text).unwrap_err().to_string();
            assert!(
                error.contains(&format!(
                    "3:1: {}",
                    record.split_whitespace().next().unwrap()
                )),
                "{error}"
            );
        }
    }

    #[test]
    fn rejects_signal_before_message() {
        assert!(matches!(
            Dbc::parse("SG_ Value : 0|8@1+ (1,0) [0|255] \"\" DASH"),
            Err(DbcError::AtRecord { .. })
        ));
    }

    #[test]
    fn finds_signal_by_complete_message_identity() {
        let dbc = Dbc::parse(
            r#"
BO_ 256 Status: 1 ECU
 SG_ Value : 0|8@1+ (1,0) [0|255] "" DASH
BO_ 512 Status: 1 ECU
 SG_ Value : 0|8@1+ (1,0) [0|255] "" DASH
"#,
        )
        .unwrap();

        let (message, signal) = dbc.find_signal(512, false, 1, "Value").unwrap();
        assert_eq!(message.dbc_id, 512);
        assert_eq!(signal.name, "Value");
        assert!(dbc.find_signal(512, false, 2, "Value").is_none());
    }

    #[test]
    fn namespace_whitespace_does_not_swallow_definitions() {
        let body = "BS_:\nBU_: ECU\nBO_ 1 M: 1 ECU\n SG_ X : 0|8@1+ (1,0) [0|255] \"\" ECU\nVAL_ 1 X 0 \"Off\";";
        for declarations in [" CM_ \r\n VAL_\t\n", "CM_ VAL_ SIG_VALTYPE_\n"] {
            let parsed = Dbc::parse(&format!("NS_ :\n{declarations}{body}")).unwrap();
            assert_eq!(parsed.messages.len(), 1);
            assert_eq!(parsed.messages[0].name, "M");
            assert_eq!(parsed.messages[0].signals.len(), 1);
            assert_eq!(parsed.messages[0].signals[0].name, "X");
            assert_eq!(
                parsed.messages[0].signals[0]
                    .value_descriptions
                    .as_deref()
                    .unwrap()[0]
                    .label,
                "Off"
            );
        }
        let malformed = format!("CM_ \"comment\"\n{body}");
        assert!(
            Dbc::parse(&malformed)
                .unwrap_err()
                .to_string()
                .contains("1:1: CM_")
        );
        let attribute = format!("BA_ \"comment\"\n BO_ 1 \"quoted : colon\";\n{body}");
        let parsed = Dbc::parse(&attribute).unwrap();
        assert_eq!(parsed.messages.len(), 1);
        assert_eq!(parsed.messages[0].name, "M");
        assert_eq!(
            parsed.messages[0].signals[0]
                .value_descriptions
                .as_deref()
                .unwrap()[0]
                .label,
            "Off"
        );
        assert_eq!(parsed.warnings.len(), 1);
    }
}
