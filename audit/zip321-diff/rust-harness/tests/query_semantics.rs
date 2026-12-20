//! Inspect the crate directly, including fields outside the WASM JSON contract.
use zip321::{TransactionRequest, Zip321Error};

fn request(query: &str) -> Result<TransactionRequest, Zip321Error> {
    let fixtures: serde_json::Value =
        serde_json::from_str(include_str!("../../../../fixtures/zip321.json")).unwrap();
    let address = fixtures["addresses"]["S"].as_str().unwrap();
    TransactionRequest::from_uri(&format!("zcash:{address}?{query}"))
}

#[test]
fn f15_bare_and_escaped_percent_have_the_same_label() {
    for query in ["label=%", "label=%25"] {
        let parsed = request(query).unwrap();
        assert_eq!(parsed.payments()[&0].label().map(String::as_str), Some("%"));
    }
}

#[test]
fn f16_empty_query_is_distinct_from_empty_components_and_bare_keys() {
    for query in ["x", "&", "x=&", "&x="] {
        assert!(matches!(request(query), Err(Zip321Error::ParseError(_))));
    }
    assert!(request("").is_ok());
    assert!(request("x=").is_ok());
}

#[test]
fn f17_mixed_case_key_survives_as_an_extension_only() {
    let mixed = request("Amount=1").unwrap();
    let payment = &mixed.payments()[&0];
    assert_eq!(payment.amount(), None);
    assert_eq!(payment.other_params(), &[("Amount".into(), "1".into())]);

    let lower = request("amount=1").unwrap();
    let payment = &lower.payments()[&0];
    assert_eq!(payment.amount().map(u64::from), Some(100_000_000));
    assert!(payment.other_params().is_empty());
}
