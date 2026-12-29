//! The engine on its own, as a server would use it. How closely it follows ProseMirror is tested in
//! `packages/engine`, against the original library.

use serde_json::{Value, json};
use vats_core::{Error, Selection, Session};

fn session(content: Value) -> Session {
    let schema = json!({
        "nodes": {
            "doc": { "content": "block+" },
            "paragraph": { "content": "inline*", "group": "block" },
            "heading": { "content": "inline*", "group": "block", "attrs": { "level": { "default": 1 } } },
            "text": { "group": "inline" }
        },
        "marks": { "bold": {}, "code": { "excludes": "_" } }
    });
    let doc = json!({ "type": "doc", "content": content });
    Session::new(&schema.to_string(), &doc.to_string()).unwrap()
}

fn paragraph(text: &str) -> Value {
    json!([{ "type": "paragraph", "content": [{ "type": "text", "text": text }] }])
}

fn content(session: &Session) -> Value {
    let doc: Value = serde_json::from_str(&session.doc_json().unwrap()).unwrap();
    doc["content"].clone()
}

fn cursor(pos: usize) -> Selection {
    Selection { anchor: pos, head: pos }
}

fn insert(session: &mut Session, pos: usize, text: &str, time: f64) {
    let slice = json!({ "content": [{ "type": "text", "text": text }] });
    let steps = json!([{ "stepType": "replace", "from": pos, "to": pos, "slice": slice }]);
    session.apply(&steps.to_string(), cursor(pos), time, false).unwrap();
}

#[test]
fn undo_takes_back_typing_in_groups() {
    let mut session = session(paragraph("a"));
    insert(&mut session, 2, "b", 0.0);
    insert(&mut session, 3, "c", 200.0);
    insert(&mut session, 4, "d", 1000.0);

    session.undo(cursor(5)).unwrap();
    assert_eq!(content(&session), paragraph("abc"));
    let change = session.undo(cursor(4)).unwrap();
    assert_eq!(content(&session), paragraph("a"));
    assert_eq!(change.selection, Some(cursor(2)));
    assert!(session.undo(cursor(2)).is_none());

    session.redo(cursor(2)).unwrap();
    session.redo(cursor(4)).unwrap();
    assert_eq!(content(&session), paragraph("abcd"));
    assert!(session.redo(cursor(5)).is_none());
}

#[test]
fn undo_takes_a_click_on_a_button_back_on_its_own() {
    let mut session = session(paragraph("a"));
    insert(&mut session, 2, "b", 0.0);
    let slice = json!({ "content": [{ "type": "text", "text": "tidy" }] });
    let steps = json!([{ "stepType": "replace", "from": 1, "to": 3, "slice": slice }]);
    session.apply(&steps.to_string(), cursor(3), 100.0, true).unwrap();
    insert(&mut session, 5, "c", 200.0);
    assert_eq!(content(&session), paragraph("tidyc"));

    session.undo(cursor(6)).unwrap();
    assert_eq!(content(&session), paragraph("tidy"));
    session.undo(cursor(5)).unwrap();
    assert_eq!(content(&session), paragraph("ab"));
    session.undo(cursor(3)).unwrap();
    assert_eq!(content(&session), paragraph("a"));
}

#[test]
fn undo_brings_back_marks_that_another_mark_replaced() {
    let bold = json!([{ "type": "paragraph", "content": [
        { "type": "text", "text": "bold", "marks": [{ "type": "bold" }] },
        { "type": "text", "text": " plain" }
    ] }]);
    let mut session = session(bold.clone());
    let all = Selection { anchor: 1, head: 11 };
    session.toggle_mark(all, r#"{"type":"code"}"#, 0.0).unwrap().unwrap();
    assert_eq!(content(&session)[0]["content"].as_array().unwrap().len(), 1);
    session.undo(all).unwrap();
    assert_eq!(content(&session), bold);
}

#[test]
fn a_refused_edit_changes_nothing() {
    let mut session = session(paragraph("an emoji 😀"));
    let before = content(&session);
    let refused = [
        json!([{ "stepType": "replace", "from": 11, "to": 11 }]),
        json!([{ "stepType": "replace", "from": 5, "to": 2 }]),
        json!([{ "stepType": "replace", "from": 1, "to": 99 }]),
        json!([{ "stepType": "replace", "from": 1, "to": 1, "slice": { "openStart": 9, "content": [] } }]),
        json!([{ "stepType": "attr", "pos": 1, "attr": "level", "value": 2 }]),
        // The first of these fits, the second does not.
        json!([{ "stepType": "replace", "from": 1, "to": 3 }, { "stepType": "replace", "from": 0, "to": 50 }]),
    ];
    for steps in refused {
        let result = session.apply(&steps.to_string(), cursor(1), 0.0, false);
        assert!(matches!(result, Err(Error::Step(_))), "{steps} gave {result:?}");
        assert_eq!(content(&session), before);
    }
    assert!(session.undo(cursor(1)).is_none());
}

#[test]
fn refuses_documents_that_do_not_fit_the_schema() {
    let mut session = session(paragraph("text"));
    for doc in [
        "nonsense",
        r#"{"type":"doc"}"#,
        r#"{"type":"doc","content":[{"type":"table"}]}"#,
    ] {
        assert!(session.reset(doc).is_err(), "{doc}");
    }
    assert_eq!(content(&session), paragraph("text"));
}
