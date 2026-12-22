use std::io::{self, Read};

fn parse(version: &str) -> (u64, u64, u64) {
    let parts: Vec<u64> = version
        .trim()
        .split('.')
        .map(|part| part.parse().unwrap())
        .collect();
    (parts[0], parts[1], parts[2])
}

fn satisfies(candidate: (u64, u64, u64), floor: (u64, u64, u64)) -> bool {
    if candidate < floor {
        return false;
    }
    candidate.0 == floor.0
}

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    let mut lines = input.lines();

    let floor = parse(lines.next().unwrap_or("").trim().trim_start_matches('^'));

    let mut best: Option<(u64, u64, u64)> = None;
    for line in lines {
        if line.trim().is_empty() {
            continue;
        }
        let candidate = parse(line);
        if satisfies(candidate, floor) && (best.is_none() || candidate > best.unwrap()) {
            best = Some(candidate);
        }
    }

    match best {
        Some((major, minor, patch)) => println!("{}.{}.{}", major, minor, patch),
        None => println!("none"),
    }
}
