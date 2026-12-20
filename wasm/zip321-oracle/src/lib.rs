use serde::Serialize;
use std::collections::BTreeMap;
use wasm_bindgen::prelude::*;
use zcash_address::{ConversionError, TryFromAddress};
use zcash_protocol::{consensus::NetworkType, memo::Memo};
use zip321::{TransactionRequest, Zip321Error};

// convert_if_network checks the decoded network before dispatching to a converter.
// Use the default (unsupported) callbacks because we only need the network check.
struct NetworkCheck;
impl TryFromAddress for NetworkCheck {
    type Error = std::convert::Infallible;
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ResultJson<'a> {
    accepted: bool,
    error_kind: Option<&'static str>,
    error: Option<String>,
    payments: Vec<Payment<'a>>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Payment<'a> {
    index: usize,
    address: String,
    amount_zatoshi: Option<String>,
    memo_encoded: Option<&'a str>,
    memo_hex: Option<String>,
    utf8_valid: Option<bool>,
    zip302_kind: Option<&'static str>,
    display_text: Option<String>,
}

fn rejected(kind: &'static str, message: String) -> String {
    serde_json::to_string(&ResultJson {
        accepted: false,
        error_kind: Some(kind),
        error: Some(message),
        payments: vec![],
    })
    .unwrap()
}

fn error_kind(err: &Zip321Error) -> &'static str {
    use Zip321Error::*;
    match err {
        InvalidBase64(_) => "InvalidBase64",
        MemoBytesError(_) => "MemoBytesError",
        TooManyPayments(_) => "TooManyPayments",
        DuplicateParameter(..) => "DuplicateParameter",
        TransparentMemo(_) => "TransparentMemo",
        ZeroValuedTransparentOutput(_) => "ZeroValuedTransparentOutput",
        SproutRecipient(_) => "SproutRecipient",
        RecipientMissing(_) => "RecipientMissing",
        ParseError(_) => "ParseError",
        _ => "Zip321Error",
    }
}

#[wasm_bindgen]
pub fn parse_zip321(
    uri: &str,
    #[wasm_bindgen(unchecked_param_type = "'mainnet' | 'testnet'")] network: &str,
) -> String {
    let net = match network {
        "testnet" => NetworkType::Test,
        "mainnet" => NetworkType::Main,
        _ => return rejected("InvalidNetwork", "Expected testnet or mainnet".into()),
    };
    let req = match TransactionRequest::from_uri(uri) {
        Ok(req) => req,
        Err(e) => return rejected(error_kind(&e), format!("{e:?}")),
    };

    // MemoBytes pads to 512 bytes, losing the distinction between explicit and
    // implicit trailing NULs. Recover the original lengths only after validation.
    let encoded: BTreeMap<_, _> = uri
        .split_once('?')
        .into_iter()
        .flat_map(|(_, query)| query.split('&'))
        .filter_map(|pair| pair.split_once('='))
        .filter_map(|(key, value)| match key {
            "memo" => Some((0, value)),
            _ => Some((key.strip_prefix("memo.")?.parse::<usize>().ok()?, value)),
        })
        .collect();
    let mut payments = Vec::new();
    for (&index, p) in req.payments() {
        if let Err(ConversionError::IncorrectNetwork { .. }) =
            p.recipient_address()
                .clone()
                .convert_if_network::<NetworkCheck>(net)
        {
            return rejected("NetworkMismatch", format!("Wrong network at index {index}"));
        }
        let mut out = Payment {
            index,
            address: p.recipient_address().encode(),
            amount_zatoshi: p.amount().map(|z| u64::from(z).to_string()),
            memo_encoded: None,
            memo_hex: None,
            utf8_valid: None,
            zip302_kind: None,
            display_text: None,
        };
        if let Some(m) = p.memo() {
            let Some(&value) = encoded.get(&index) else {
                return rejected("MissingMemoEncoding", format!("Memo at index {index}"));
            };
            let Some(raw) = m.as_array().get(..value.len() * 3 / 4) else {
                return rejected("MemoBytesError", format!("Memo at index {index}"));
            };
            out.memo_encoded = Some(value);
            out.memo_hex = Some(hex::encode(raw));
            out.utf8_valid = Some(std::str::from_utf8(raw).is_ok());
            out.zip302_kind = Some(match Memo::try_from(m.clone()) {
                Ok(Memo::Empty) => "EMPTY",
                Ok(Memo::Text(t)) => {
                    out.display_text = Some(t.into());
                    "TEXT"
                }
                Ok(Memo::Arbitrary(_)) => "ARBITRARY",
                Ok(Memo::Future(_)) => "RESERVED",
                Err(_) => "INVALID_TEXT",
            });
        }
        payments.push(out);
    }
    serde_json::to_string(&ResultJson {
        accepted: true,
        error_kind: None,
        error: None,
        payments,
    })
    .unwrap()
}
