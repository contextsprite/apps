//! Health through the real app core against a real box: the phone feeds
//! it, reads it back, and chooses what of it is shared.

use std::collections::HashMap;
use std::sync::Arc;

use sprite_core::{FedRow, Sprite};

mod common;
use common::{Secrets, TestBox};

#[test]
fn health_is_fed_read_back_and_shared_by_kind() {
    let tmp = tempfile::tempdir().unwrap();
    let sprite_box = TestBox::start(&tmp.path().join("box"));
    let phone = Sprite::open(tmp.path().join("phone").to_string_lossy().into_owned(), Secrets::new(&Arc::default())).unwrap();
    phone.claim_with_link(sprite_box.link(), None, "Samira".into(), "iPhone".into()).unwrap();

    let plugin = phone.connectors().unwrap().into_iter().find(|p| p.id == "health").expect("every box has it");
    assert_eq!(plugin.fed_by, "phone");
    let source = phone.add_source("health".into(), String::new(), HashMap::new()).unwrap();
    assert!(source.shared.is_empty(), "nothing is shared at first");

    let day = |id: &str, fields: &str| FedRow {
        id: id.into(),
        at: 1000,
        title: "4 January".into(),
        text: String::new(),
        fields_json: fields.into(),
    };
    for kind in &plugin.writes {
        phone
            .feed_items(
                source.id.clone(),
                kind.clone(),
                vec![day(&format!("{kind}-a"), "{}"), day(&format!("{kind}-b"), r#"{"steps":9000}"#)],
                None,
            )
            .unwrap();
    }
    // What was deleted on the phone goes: only what is named is kept.
    phone
        .feed_items(source.id.clone(), "sleep".into(), vec![], Some(vec!["sleep-b".into()]))
        .unwrap();
    let left = phone.fed_items(source.id.clone(), "sleep".into(), 10).unwrap();
    assert_eq!((left.len(), left[0].fields_json.as_str()), (1, r#"{"steps":9000}"#));

    let shared = phone.share_source(source.id.clone(), vec!["sleep".into(), "workout".into()]).unwrap();
    assert_eq!(shared.shared, ["sleep", "workout"]);
    assert!(phone.share_source(source.id.clone(), vec!["email".into()]).is_err());
    // Another change leaves the choice as it is.
    phone.pause_source(source.id.clone(), true).unwrap();
    assert_eq!(phone.sources().unwrap()[0].shared, ["sleep", "workout"]);
    assert!(phone.share_source(source.id, vec![]).unwrap().shared.is_empty());
    // A notice that is not there cannot be answered.
    assert!(phone.answer_notice(99, "useful".into()).is_err());
}
