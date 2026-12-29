/// Matches JavaScript `Math.round(x)` semantics for both positive and negative finite floats:
/// ties round toward +Infinity (`Math.floor(x + 0.5)`).
#[inline]
pub fn js_round(x: f64) -> f64 {
    (x + 0.5).floor()
}

/// Rounds `x` to decimal precision given by `scale` (e.g. `10.0`, `100.0`, `1000.0`, `10000.0`)
/// matching JavaScript's `Math.round(x * scale) / scale`.
#[inline]
pub fn round_decimals(x: f64, scale: f64) -> f64 {
    let val = js_round(x * scale) / scale;
    // Normalize -0.0 to 0.0 to match JSON serialization expectations cleanly
    if val == 0.0 {
        0.0
    } else {
        val
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn js_round_handles_positive_and_negative_ties() {
        assert_eq!(js_round(2.5), 3.0);
        assert_eq!(js_round(2.4), 2.0);
        assert_eq!(js_round(-2.5), -2.0);
        assert_eq!(js_round(-2.6), -3.0);
        assert_eq!(round_decimals(-0.0001, 10.0), 0.0);
        assert_eq!(round_decimals(1.23456, 1000.0), 1.235);
    }
}
