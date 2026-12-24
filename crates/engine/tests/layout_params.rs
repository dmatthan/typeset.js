//! Checks that the layout parameters that the reader sends (`LayoutParams` in
//! app/src/core/types.ts) have the same fields as those that the engine reads (`Request`). Both are
//! compared with `layout-params.json`: here, and for TypeScript in
//! app/src/core/layout-params.check.ts. A field that only one side has is an error.
use typeset_engine::Request;

const FIXTURE: &str = include_str!("layout-params.json");

#[test]
fn the_reader_s_parameters_are_the_engine_s() {
    let r: Request = serde_json::from_str(FIXTURE).unwrap();
    assert_eq!((r.size, r.measure, r.rows, r.head_rows, r.lh), (19.0, 580.0, 24, 7, 28.5));
    assert_eq!((r.justify, r.hyphenate, r.round, r.app_units, r.link_runs), (true, true, false, false, false));
    assert_eq!(
        (r.font.as_slice(), r.wght, r.bold, r.ls, r.ws),
        (&["Literata".to_string()][..], 400.0, 650.0, 0.0, 0.5)
    );
    assert_eq!((r.axes.as_slice(), r.space_kern), (&[("opsz".to_string(), 12.0)][..], 2));
}

#[test]
fn a_field_missing_or_unknown_is_an_error() {
    let full: serde_json::Map<String, serde_json::Value> = serde_json::from_str(FIXTURE).unwrap();
    for key in full.keys() {
        let mut less = full.clone();
        less.remove(key);
        assert!(serde_json::from_value::<Request>(less.into()).is_err(), "the engine accepted a request without {key}");
    }
    let mut more = full.clone();
    more.insert("leading".into(), 1.5.into());
    assert!(
        serde_json::from_value::<Request>(more.into()).is_err(),
        "the engine accepted a request with an unknown field"
    );
}
