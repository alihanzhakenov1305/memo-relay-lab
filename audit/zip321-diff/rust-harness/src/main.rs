use serde::{Deserialize, Serialize};
use std::env;
use std::fs;
use zcash_protocol::memo::Memo;
use zip321::{memo_to_base64, TransactionRequest};

#[derive(Deserialize)]
struct InputFile {
    cases: Vec<InputCase>,
}

#[derive(Deserialize)]
struct InputCase {
    id: String,
    uri: String,
}

#[derive(Serialize)]
struct OutputFile {
    parser: String,
    version: String,
    #[serde(rename = "zcashProtocolVersion")]
    zcash_protocol_version: String,
    #[serde(rename = "zcashAddressVersion")]
    zcash_address_version: String,
    results: Vec<CaseResult>,
}

#[derive(Serialize)]
struct CaseResult {
    id: String,
    accepted: bool,
    error: Option<String>,
    #[serde(rename = "paymentsCount")]
    payments_count: Option<usize>,
    amount: Option<String>,
    payments: Option<Vec<PaymentOut>>,
}

#[derive(Serialize)]
struct PaymentOut {
    index: usize,
    address: String,
    #[serde(rename = "amountZatoshi")]
    amount_zatoshi: Option<String>,
    #[serde(rename = "memoEncoded")]
    memo_encoded: Option<String>,
    #[serde(rename = "memoPaddedHex")]
    memo_padded_hex: Option<String>,
    #[serde(rename = "memoPaddedByteLength")]
    memo_padded_byte_length: Option<usize>,
    #[serde(rename = "memoTrimmedHex")]
    memo_trimmed_hex: Option<String>,
    #[serde(rename = "memoTrimmedByteLength")]
    memo_trimmed_byte_length: Option<usize>,
    #[serde(rename = "zip302Kind")]
    zip302_kind: Option<String>,
    #[serde(rename = "displayText")]
    display_text: Option<String>,
    #[serde(rename = "codePoints")]
    code_points: Option<Vec<String>>,
    #[serde(rename = "zip302Error")]
    zip302_error: Option<String>,
}

fn to_hex(bytes: &[u8]) -> String {
    let mut s = String::with_capacity(bytes.len() * 2);
    for b in bytes {
        use std::fmt::Write;
        let _ = write!(&mut s, "{:02x}", b);
    }
    s
}

fn code_points(s: &str) -> Vec<String> {
    s.chars()
        .map(|c| format!("U+{:04X}", c as u32))
        .collect()
}

fn main() {
    let args: Vec<String> = env::args().collect();
    if args.len() != 3 {
        eprintln!("Usage: {} <inputs.json> <output.json>", args[0]);
        std::process::exit(1);
    }
    let raw = fs::read_to_string(&args[1]).expect("read inputs.json");
    let input: InputFile = serde_json::from_str(&raw).expect("parse inputs.json");

    let mut results = Vec::with_capacity(input.cases.len());

    for case in input.cases {
        match TransactionRequest::from_uri(&case.uri) {
            Ok(req) => {
                let mut payments_out = Vec::new();
                for (idx, p) in req.payments() {
                    let amount_zatoshi = p.amount().map(|z| u64::from(z).to_string());
                    let address = p.recipient_address().encode();
                    let (
                        memo_encoded,
                        memo_padded_hex,
                        memo_padded_byte_length,
                        memo_trimmed_hex,
                        memo_trimmed_byte_length,
                        zip302_kind,
                        display_text,
                        cp,
                        zip302_error,
                    ) = match p.memo() {
                        Some(m) => {
                            let padded = m.as_array();
                            let trimmed = m.as_slice();
                            let (kind, text, cps, zerr) = match Memo::try_from(m.clone()) {
                                Ok(Memo::Empty) => (Some("EMPTY".to_string()), None, None, None),
                                Ok(Memo::Text(t)) => {
                                    let s = String::from(t);
                                    let c = code_points(&s);
                                    (Some("TEXT".to_string()), Some(s), Some(c), None)
                                }
                                Ok(Memo::Arbitrary(_)) => (Some("ARBITRARY".to_string()), None, None, None),
                                Ok(Memo::Future(_)) => (Some("RESERVED".to_string()), None, None, None),
                                Err(e) => (Some("INVALID_TEXT".to_string()), None, None, Some(format!("{e:?}"))),
                            };
                            (
                                Some(memo_to_base64(m)),
                                Some(to_hex(padded)),
                                Some(padded.len()),
                                Some(to_hex(trimmed)),
                                Some(trimmed.len()),
                                kind,
                                text,
                                cps,
                                zerr,
                            )
                        }
                        None => (None, None, None, None, None, None, None, None, None),
                    };

                    payments_out.push(PaymentOut {
                        index: *idx,
                        address,
                        amount_zatoshi,
                        memo_encoded,
                        memo_padded_hex,
                        memo_padded_byte_length,
                        memo_trimmed_hex,
                        memo_trimmed_byte_length,
                        zip302_kind,
                        display_text,
                        code_points: cp,
                        zip302_error,
                    });
                }
                let first_amount = payments_out
                    .first()
                    .and_then(|p| p.amount_zatoshi.clone());
                let count = payments_out.len();
                results.push(CaseResult {
                    id: case.id,
                    accepted: true,
                    error: None,
                    payments_count: Some(count),
                    amount: first_amount,
                    payments: Some(payments_out),
                });
            }
            Err(e) => {
                results.push(CaseResult {
                    id: case.id,
                    accepted: false,
                    error: Some(format!("{e:?}")),
                    payments_count: None,
                    amount: None,
                    payments: None,
                });
            }
        }
    }

    let out = OutputFile {
        parser: "rust-zip321".to_string(),
        version: "0.11.0".to_string(),
        zcash_protocol_version: "0.12.1".to_string(),
        zcash_address_version: "0.15.1".to_string(),
        results,
    };

    let json = serde_json::to_string_pretty(&out).expect("serialize output");
    fs::write(&args[2], format!("{json}\n")).expect("write output json");
    println!("Wrote {} Rust zip321 results to {}", out.results.len(), args[2]);
}
