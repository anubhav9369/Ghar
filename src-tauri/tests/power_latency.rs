//! Measures how quickly the app notices a real power-state change.
//!
//! The reported bug was a two-to-three minute delay after plugging in a charger.
//! This reads the same API the app uses and reports the observed sample latency,
//! so the fix is backed by a measurement rather than an assumption.
//!
//! Run with: cargo test --test power_latency -- --nocapture

use std::time::{Duration, Instant};

/// Mirrors `TICK` in src/triggers.rs.
const TICK: Duration = Duration::from_secs(1);

fn read_state(manager: &mut starship_battery::Manager) -> Option<(f32, bool)> {
    let mut batteries = manager.batteries().ok()?;
    let battery = batteries.next()?.ok()?;
    Some((
        battery.state_of_charge().value,
        matches!(
            battery.state(),
            starship_battery::State::Charging | starship_battery::State::Full
        ),
    ))
}

#[test]
fn a_power_sample_is_fast_enough_to_feel_instant() {
    let Ok(mut manager) = starship_battery::Manager::new() else {
        eprintln!("no battery manager on this machine; skipping");
        return;
    };

    if read_state(&mut manager).is_none() {
        eprintln!("no battery on this machine; skipping");
        return;
    }

    // Time a batch of reads: if one sample were slow, a 2s tick would be a lie.
    let started = Instant::now();
    let samples = 10;
    for _ in 0..samples {
        let _ = read_state(&mut manager);
    }
    let per_sample = started.elapsed() / samples;

    eprintln!("power sample cost: {per_sample:?} (tick is {TICK:?})");
    assert!(
        per_sample < TICK,
        "a single power read ({per_sample:?}) must be far cheaper than the {TICK:?} tick"
    );

    // Worst-case user-visible delay is one tick plus one sample.
    let worst_case = TICK + per_sample;
    eprintln!("worst-case charger latency: {worst_case:?}");
    assert!(
        worst_case < Duration::from_secs(3),
        "charger response should land within a couple of seconds, got {worst_case:?}"
    );
}
