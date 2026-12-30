//! UTF-16 offset conversion and incremental delta application (mirrors `core/textdelta`).
//!
//! CodeMirror 6 reports document offsets in UTF-16 code units, while Rust strings
//! are UTF-8. This module handles BMP characters (e.g., Korean Hangul: 1 UTF-16 unit,
//! 3 UTF-8 bytes) and non-BMP characters (e.g., emoji: 2 UTF-16 units, 4 UTF-8 bytes).

use crate::{CoreError, CoreResult, TextDelta};

/// Length of `s` measured in UTF-16 code units.
pub fn len_utf16(s: &str) -> usize {
    s.encode_utf16().count()
}

/// Convert a UTF-16 code unit offset into a valid UTF-8 byte offset in `s`.
/// Returns an error if the offset is out of bounds or splits a surrogate pair.
pub fn utf16_to_byte_offset(s: &str, target_u16: usize) -> CoreResult<usize> {
    if target_u16 == 0 {
        return Ok(0);
    }
    let mut cur_u16 = 0usize;
    for (byte_idx, ch) in s.char_indices() {
        if cur_u16 == target_u16 {
            return Ok(byte_idx);
        }
        let step = ch.len_utf16();
        if cur_u16 + step > target_u16 {
            return Err(CoreError::Other(format!(
                "UTF-16 오프셋({target_u16})이 서로게이트 페어 중간을 가리킵니다"
            )));
        }
        cur_u16 += step;
    }
    if cur_u16 == target_u16 {
        return Ok(s.len());
    }
    Err(CoreError::Other(format!(
        "UTF-16 오프셋({target_u16})이 문서 길이({cur_u16})를 벗어났습니다"
    )))
}

/// Apply a sequence of incremental deltas (sequentially, matching CodeMirror 6 `ChangeDesc` or
/// already-rebased deltas) onto `base`.
pub fn apply(base: &str, deltas: &[TextDelta]) -> CoreResult<String> {
    let mut out = base.to_string();
    for d in deltas {
        if d.from > d.to {
            return Err(CoreError::Other(format!(
                "잘못된 델타 범위: from({}) > to({})",
                d.from, d.to
            )));
        }
        let start = utf16_to_byte_offset(&out, d.from)?;
        let end = utf16_to_byte_offset(&out, d.to)?;
        out.replace_range(start..end, &d.insert);
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn handles_korean_and_emoji_surrogate_pairs() {
        let base = "안녕 🚀 세계";
        assert_eq!(len_utf16("안녕 "), 3);
        assert_eq!(len_utf16("🚀"), 2);
        // Replace rocket emoji (UTF-16 3..5) with star
        let updated = apply(
            base,
            &[TextDelta {
                from: 3,
                to: 5,
                insert: "★".to_string(),
            }],
        )
        .unwrap();
        assert_eq!(updated, "안녕 ★ 세계");

        // Splitting surrogate pair must fail
        assert!(utf16_to_byte_offset(base, 4).is_err());
    }

    #[test]
    fn applies_multiple_deltas_sequentially() {
        let base = "Hello World";
        let updated = apply(
            base,
            &[
                TextDelta {
                    from: 5,
                    to: 11,
                    insert: " 한글!".to_string(),
                },
                TextDelta {
                    from: 0,
                    to: 5,
                    insert: "안녕".to_string(),
                },
            ],
        )
        .unwrap();
        assert_eq!(updated, "안녕 한글!");
    }
}
