use std::collections::{BTreeMap, BTreeSet};

fn target(dir: &str, spec: &str, paths: &BTreeMap<&str, usize>) -> Option<usize> {
    let mut parts: Vec<_> = dir.split('/').filter(|s| !s.is_empty()).collect();
    for part in spec.split('/') {
        match part {
            "" | "." => {}
            ".." => {
                parts.pop()?;
            }
            s => parts.push(s),
        }
    }
    let path = parts.join("/");
    if let Some(&index) = paths.get(path.as_str()) {
        return Some(index);
    }
    // A bundler's extension priority isn't known. Leave ambiguous imports unlinked.
    let mut found = None;
    for prefix in ["", "/index"] {
        for ext in ["ts", "tsx", "js", "jsx", "mts", "mjs", "cts", "cjs"] {
            if let Some(&index) = paths.get(format!("{path}{prefix}.{ext}").as_str()) {
                if found.is_some() {
                    return None;
                }
                found = Some(index);
            }
        }
    }
    found
}

pub(super) type Paths = BTreeMap<String, BTreeMap<usize, String>>;

pub(super) struct Plan {
    pub order: Vec<(String, usize, usize)>,
    pub groups: BTreeMap<(String, usize), Vec<usize>>,
    pub edges: BTreeSet<(usize, usize)>,
}

pub(super) fn plan(
    paths: &Paths,
    imports: &[Vec<String>],
    dependencies: bool,
    sizes: &[usize],
) -> Plan {
    let mut plan = Plan {
        order: vec![],
        groups: BTreeMap::new(),
        edges: BTreeSet::new(),
    };
    let mut neighbors = vec![Vec::new(); imports.len()];
    for (snapshot, files) in paths {
        let lookup = files
            .iter()
            .map(|(&i, p)| (p.as_str(), i))
            .collect::<BTreeMap<_, _>>();

        for (&i, path) in files {
            let dir = path.rsplit_once('/').map_or("", |(dir, _)| dir);

            if dependencies {
                for spec in &imports[i] {
                    if let Some(j) = target(dir, spec, &lookup) {
                        if i != j && plan.edges.insert((i, j)) {
                            neighbors[i].push(j);
                            neighbors[j].push(i);
                        }
                    }
                }
            }
        }
        let mut seen = BTreeSet::new();
        let mut isolated = BTreeMap::new();
        for (&i, path) in files {
            if !seen.insert(i) {
                continue;
            }
            let dir = path.rsplit_once('/').map_or("", |(dir, _)| dir);
            if neighbors[i].is_empty() {
                isolated.entry(dir).or_insert_with(Vec::new).push(i);
                continue;
            }
            let members = plan.groups.entry((snapshot.clone(), i)).or_default();
            let mut pending = vec![i];
            while let Some(index) = pending.pop() {
                members.push(index);
                for &next in &neighbors[index] {
                    if seen.insert(next) {
                        pending.push(next);
                    }
                }
            }
        }
        // Keep unrelated directories together when they fit, instead of
        // spending one request per unsupported language or isolated folder.
        let mut used = 0;
        let mut bin = None;
        for indices in isolated.into_values() {
            let bytes: usize = indices.iter().map(|&i| sizes[i]).sum();
            if !dependencies || used + bytes > super::CONTEXT_BYTES {
                used = 0;
                bin = None;
            }
            let id = *bin.get_or_insert(indices[0]);
            plan.groups
                .entry((snapshot.clone(), id))
                .or_default()
                .extend(indices);
            used += bytes;
        }
    }
    for ((snapshot, group), members) in &mut plan.groups {
        if dependencies && !neighbors[members[0]].is_empty() {
            members.sort_unstable();
            order_related(members, &neighbors, sizes);
        }
        plan.order
            .extend(members.iter().map(|&i| (snapshot.clone(), *group, i)));
    }
    if !dependencies {
        plan.order.sort_by_key(|(snapshot, _, index)| {
            let path = &paths[snapshot][index];
            (
                snapshot.clone(),
                path.rsplit_once('/').map_or("", |(dir, _)| dir).to_owned(),
            )
        });
    }
    plan
}

// Grow each estimated batch around small, well-connected files. A direct
// link to an already selected file takes precedence over global fan-out.
fn order_related(members: &mut [usize], neighbors: &[Vec<usize>], sizes: &[usize]) {
    use std::cmp::Reverse;
    let mut hits = vec![0usize; neighbors.len()];
    let mut remaining = super::CONTEXT_BYTES;
    for pos in 0..members.len() {
        let mut best = None;
        for pass in 0..2 {
            best = (pos..members.len())
                .filter(|&i| pass == 1 || sizes[members[i]] <= remaining)
                .max_by_key(|&i| {
                    let id = members[i];
                    (
                        hits[id],
                        neighbors[id].len() * 1_000_000 / (1024 + sizes[id]),
                        Reverse(sizes[id]),
                        Reverse(id),
                    )
                });
            if best.is_some() {
                break;
            }
            hits.fill(0);
        }
        members.swap(pos, best.unwrap());
        let current = members[pos];
        if sizes[current] > remaining {
            remaining = super::CONTEXT_BYTES - (sizes[current] - remaining) % super::CONTEXT_BYTES;
        } else {
            remaining -= sizes[current];
        }
        for &next in &neighbors[current] {
            hits[next] += 1;
        }
    }
}
