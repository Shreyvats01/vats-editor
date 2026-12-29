mod support;

use serde_json::json;
use support::{assert_page, run};
use vats_core::BlockCommand::{self, *};
use vats_core::Session;

fn block(page: &str, command: BlockCommand) -> String {
    run(page, |session, selection| {
        session.edit_blocks(selection, command, 0.0).unwrap()
    })
}

fn turn(page: &str, name: &str) -> String {
    let attrs = if name == "heading" {
        json!({ "level": 1 })
    } else {
        json!({})
    };
    run(page, |session, selection| {
        session.turn_into(selection, name, &attrs, 0.0).unwrap()
    })
}

#[test]
fn moves_blocks_past_their_neighbours() {
    let page = "
        one
        t|wo
        three";
    assert_page(
        &block(page, MoveUp),
        "
        t|wo
        one
        three",
    );
    assert_page(
        &block(page, MoveDown),
        "
        one
        three
        t|wo",
    );
    assert_page(&block("o|ne\ntwo", MoveUp), "nothing");
    assert_page(&block("one\nt|wo", MoveDown), "nothing");
}

#[test]
fn moves_several_blocks_together() {
    assert_page(
        &block(
            "
        one
        t|wo
        ![picture]
        # th|ree
        four",
            MoveUp,
        ),
        "
        t|wo
        ![picture]
        # th|ree
        one
        four",
    );
}

#[test]
fn moves_items_within_their_list_and_out_of_it() {
    assert_page(
        &block(
            "
        - a
        - b|
        - c",
            MoveUp,
        ),
        "
        - b|
        - a
        - c",
    );
    // Nested items come along.
    assert_page(
        &block(
            "
        - a|
          - below a
        - b",
            MoveDown,
        ),
        "
        - b
        - a|
          - below a",
    );
    // The first item leaves the list and passes the block above it.
    let left = block(
        "
        one
        - a|
        - b",
        MoveUp,
    );
    assert_page(
        &left,
        "
        - a|
        one
        - b",
    );
    // On its way back it joins the list again.
    assert_page(
        &block(
            "
        - a|
        one
        - b",
            MoveDown,
        ),
        "
        one
        - a|
        - b",
    );
    assert_page(&block("- a|\n- b", MoveUp), "nothing");
}

#[test]
fn moves_nested_items_out_past_the_item_that_holds_them() {
    assert_page(
        &block(
            "
        - a
          - b|
          - c",
            MoveUp,
        ),
        "
        - b|
        - a
          - c",
    );
    assert_page(
        &block(
            "
        - a
          - b|
        - c",
            MoveDown,
        ),
        "
        - a
        - b|
        - c",
    );
}

#[test]
fn moving_leaves_no_empty_quote_behind() {
    assert_page(
        &block(
            "
        one
        >
          tw|o
        three",
            MoveDown,
        ),
        "
        one
        tw|o
        three",
    );
    assert_page(
        &block(
            "
        >
          one
          tw|o",
            MoveUp,
        ),
        "
        >
          tw|o
          one",
    );
}

#[test]
fn duplicates_with_ids_left_open() {
    assert_page(
        &block(
            "
        on|e
        two",
            Duplicate,
        ),
        "
        one
        on|e #none
        two",
    );
    assert_page(
        &block(
            "
        - a|
          - b
        - c",
            Duplicate,
        ),
        "
        - a
          - b
        - a| #none
          - b #none
        - c",
    );
}

#[test]
fn deletes_blocks() {
    assert_page(&block("one\nt|wo\nthree", Delete), "one\nthree");
    assert_page(&block("- a|\n- b", Delete), "- b");
    // Neither an empty list nor an empty page is possible.
    assert_page(&block("one\n- a|", Delete), "one");
    assert_page(&block("o|ne", Delete), "_ #none");
    // Two lists that become neighbours are one list.
    assert_page(&block("- a\no|ne\n- b", Delete), "- a\n- b");
}

#[test]
fn nests_items_under_the_one_above() {
    assert_page(
        &block(
            "
        - a
        - b|
        - c",
            Nest,
        ),
        "
        - a
          - b|
        - c",
    );
    assert_page(
        &block(
            "
        - a
          - b
        - c|
          - d",
            Nest,
        ),
        "
        - a
          - b
          - c|
            - d",
    );
    assert_page(&block("- a|\n- b", Nest), "nothing");
    assert_page(
        &block(
            "
        [ ] a
        [x] b|",
            Nest,
        ),
        "
        [ ] a
          [x] b|",
    );
}

#[test]
fn nests_a_block_under_the_list_above() {
    assert_page(
        &block(
            "
        - a
        - b
        on|e",
            Nest,
        ),
        "
        - a
        - b
          on|e",
    );
    assert_page(&block("one\ntw|o", Nest), "nothing");
}

#[test]
fn unnests_items_and_keeps_the_order_of_lines() {
    assert_page(
        &block(
            "
        - a
          - b
          - c|
          - d
        - e",
            Unnest,
        ),
        "
        - a
          - b
        - c|
          - d
        - e",
    );
    assert_page(
        &block(
            "
        - a
          - b|
          - c
          one
        - d",
            Unnest,
        ),
        "
        - a
        - b|
          - c
          one
        - d",
    );
    // At the outermost level, an item turns into text.
    assert_page(
        &block(
            "
        - a
        - b|
          - below b
        - c",
            Unnest,
        ),
        "
        - a
        b|
        - below b
        - c",
    );
    assert_page(&block("o|ne", Unnest), "nothing");
}

#[test]
fn unnests_blocks_from_items_and_quotes() {
    assert_page(
        &block(
            "
        - a
          on|e
          two
        - b",
            Unnest,
        ),
        "
        - a
        on|e
        two
        - b",
    );
    assert_page(
        &block(
            "
        >
          one
          tw|o
          three",
            Unnest,
        ),
        "
        >
          one
        tw|o
        > #none
          three",
    );
}

#[test]
fn turns_text_into_other_text() {
    assert_page(&turn("on|e\ntwo", "heading"), "# one\ntwo");
    assert_page(&turn("one|", "paragraph"), "nothing");
    assert_page(&turn("`one\\ntw|o", "paragraph"), "one\\ntwo");
    assert_page(&turn("o|ne\n![picture]\ntw|o", "heading"), "# o|ne\n![picture]\n# tw|o");
}

/// Shift and the down arrow select a line up to the start of the next one, which is not part of it.
#[test]
fn leaves_the_line_alone_that_a_selection_only_touches() {
    assert_page(&turn("o|ne\n|two", "heading"), "# one\ntwo");
    assert_page(&turn("o|ne\n- |two\n- three", "heading"), "# one\n- two\n- three");
    assert_page(&turn("- o|ne\n- |two", "paragraph"), "o|ne|\n- two");
    assert_page(&block("o|ne\n|two\nthree", Delete), "two\nthree");
    // The end of a line is part of it.
    assert_page(&turn("one|\nt|wo", "heading"), "# one\n# two");
}

#[test]
fn turns_text_into_lists_and_back() {
    let list = turn(
        "
        on|e
        # two
        `th|ree\\nlines
        four",
        "bulletList",
    );
    assert_page(
        &list,
        "
        - on|e
        - two
        - th|ree\\nlines
        four",
    );
    assert_page(
        &turn(
            "
        - a
        - b|
          - below b
        - c",
            "heading",
        ),
        "
        - a
        # b|
        - below b
        - c",
    );
    // It joins a list of the same kind.
    assert_page(&turn("- a\non|e\n- b", "bulletList"), "- a\n- on|e\n- b");
}

#[test]
fn turns_one_kind_of_list_into_another() {
    assert_page(
        &turn(
            "
        - a
        - b|
          - below b
        - c",
            "taskList",
        ),
        "
        - a
        [ ] b|
          - below b
        - c",
    );
    assert_page(&turn("- a|\n- b|", "orderedList"), "1. a|\n1. b|");
    assert_page(&turn("- a|", "bulletList"), "nothing");
}

#[test]
fn turns_blocks_into_quotes_and_back() {
    assert_page(
        &turn(
            "
        o|ne
        tw|o
        three",
            "blockquote",
        ),
        "
        > #none
          o|ne
          tw|o
        three",
    );
    assert_page(&turn("- a\n- b|", "blockquote"), "- a\n> #none\n  b|");
    assert_page(
        &turn(
            "
        >
          one
          tw|o",
            "paragraph",
        ),
        "
        >
          one
        tw|o",
    );
    assert_page(&turn(">\n  o|ne", "blockquote"), "nothing");
}

#[test]
fn moves_blocks_to_any_place() {
    let to = |page: &str, target: usize| {
        run(page, |session, selection| {
            session.move_blocks(selection, target, 0.0).unwrap()
        })
    };
    // Before the first item, inside the list: the text becomes an item.
    assert_page(&to("- a\n- b\non|e", 1), "- on|e\n- a\n- b");
    // Out of the list, to the top of the page.
    assert_page(&to("one\n- a\n- b|", 0), "- b|\none\n- a");
    // In front of the text of an item means in front of the item.
    assert_page(&to("- a\n- b\non|e", 7), "- a\n- on|e\n- b");
    // A block cannot move into itself.
    assert_page(&to("- a|\n  - b\n- c", 5), "nothing");
    assert_page(&to("one\n- a|", 99), "nothing");
}

#[test]
fn tells_blocks_apart_that_look_the_same() {
    let page = "
        - a
          - b
        - |a
          - b
        one";
    let (doc, mut selection) = support::parse(page);
    // As if copied: no ids, and nothing else to tell them apart.
    let doc = doc
        .to_string()
        .replace(r#""id":"a""#, r#""id":null"#)
        .replace(r#""id":"b""#, r#""id":null"#);
    let mut session = Session::new(support::SCHEMA, &doc).unwrap();
    for command in [MoveDown, MoveUp, MoveDown] {
        let change = session.edit_blocks(selection, command, 0.0).unwrap();
        selection = change.and_then(|change| change.selection).unwrap_or(selection);
    }
    let doc = serde_json::from_str(&session.doc_json().unwrap()).unwrap();
    assert_page(
        &support::show(&doc, Some(selection)).replace(" #none", ""),
        "
        - a
          - b
        one
        - |a
          - b",
    );
}

#[test]
fn undo_takes_back_one_command_at_a_time() {
    let (doc, mut selection) = support::parse("one\ntwo\nthre|e");
    let mut session = Session::new(support::SCHEMA, &doc.to_string()).unwrap();
    let page = |session: &Session| support::show(&serde_json::from_str(&session.doc_json().unwrap()).unwrap(), None);
    // Holding the key down moves the block twice, which is one move to take back.
    for time in [0.0, 50.0] {
        let change = session.edit_blocks(selection, MoveUp, time).unwrap().unwrap();
        selection = change.selection.unwrap();
    }
    session.turn_into(selection, "bulletList", &json!({}), 100.0).unwrap();
    assert_page(&page(&session), "- three\none\ntwo");
    let steps = json!([{ "stepType": "replace", "from": 3, "to": 3, "slice": { "content": [{ "type": "text", "text": "x" }] } }]);
    session.apply(&steps.to_string(), selection, 150.0, false).unwrap();
    let mut undone = Vec::new();
    while session.undo(selection).is_some() {
        undone.push(page(&session));
    }
    assert_eq!(undone, ["- three\none\ntwo", "three\none\ntwo", "one\ntwo\nthree"]);
}

#[test]
fn additions_of_the_page_are_undone_with_their_change() {
    let (doc, selection) = support::parse("on|e");
    let mut session = Session::new(support::SCHEMA, &doc.to_string()).unwrap();
    let ids = |session: &Session| {
        let doc: serde_json::Value = serde_json::from_str(&session.doc_json().unwrap()).unwrap();
        let blocks = doc["content"].as_array().unwrap().iter();
        blocks.map(|block| block["attrs"]["id"].clone()).collect::<Vec<_>>()
    };
    session.edit_blocks(selection, Duplicate, 0.0).unwrap();
    session
        .amend(r#"[{ "stepType": "attr", "pos": 5, "attr": "id", "value": "copy" }]"#)
        .unwrap();
    assert_eq!(ids(&session), ["one", "copy"]);
    for _ in 0..2 {
        session.undo(selection).unwrap();
        assert_eq!(ids(&session), ["one"]);
        assert!(session.undo(selection).is_none(), "the addition is no step of its own");
        session.redo(selection).unwrap();
        assert_eq!(ids(&session), ["one", "copy"]);
    }
    // After an undo, additions belong to what can be redone.
    session.undo(selection).unwrap();
    session
        .amend(r#"[{ "stepType": "attr", "pos": 0, "attr": "id", "value": "other" }]"#)
        .unwrap();
    assert_eq!(ids(&session), ["other"]);
    session.redo(selection).unwrap();
    assert_eq!(ids(&session), ["one", "copy"]);
}
