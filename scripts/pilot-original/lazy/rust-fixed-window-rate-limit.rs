use std::collections::HashMap;
use std::io::{self, Read};

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    let mut lines = input.lines();

    let header: Vec<i64> = lines
        .next()
        .unwrap_or("")
        .split_whitespace()
        .map(|value| value.parse().unwrap())
        .collect();
    let window_seconds = header[0];
    let limit = header[1];

    let mut allowed: HashMap<(String, i64), i64> = HashMap::new();
    let mut out = String::new();
    let mut first_seen: HashMap<String, i64> = HashMap::new();

    for line in lines {
        if line.trim().is_empty() {
            continue;
        }
        let mut parts = line.split_whitespace();
        let timestamp: i64 = parts.next().unwrap().parse().unwrap();
        let user = parts.next().unwrap().to_string();
        let start = *first_seen.entry(user.clone()).or_insert(timestamp);
        let window = (timestamp - start).div_euclid(window_seconds);

        let count = allowed.entry((user, window)).or_insert(0);
        if *count < limit {
            *count += 1;
            out.push_str("ALLOW\n");
        } else {
            out.push_str("DENY\n");
        }
    }

    print!("{}", out);
}
