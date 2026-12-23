//! Theme Mixer: files from several open packages put into the project, and files left out of
//! it, as one undoable change.

use super::*;

/// The files taken from one open package.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompositionSourceRequest {
    pub id: String,
    pub selection: Vec<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompositionRequest {
    pub sources: Vec<CompositionSourceRequest>,
    /// Files, folders and component archives the theme loses first.
    pub remove: Vec<String>,
    pub policy: ConflictPolicy,
}

#[derive(Debug, Default)]
pub struct Composition {
    pub result: BulkResult,
    /// The paths written, by the id of the source they came from.
    pub taken: BTreeMap<String, Vec<String>>,
}

struct Write {
    source_id: String,
    path: String,
    blob: BlobRef,
    credit: Arc<Credit>,
}

pub fn apply(
    project: &mut Project,
    sources: &[(String, &Project)],
    request: &CompositionRequest,
) -> AppResult<Composition> {
    // Only leaving files out is a composition too.
    if request.remove.is_empty() && request.sources.iter().all(|s| s.selection.is_empty()) {
        return Err(AppError::invalid("Choose at least one file to mix in."));
    }

    let mut remove_files = BTreeSet::new();
    let mut remove_containers = BTreeSet::new();
    for path in &request.remove {
        let expanded = project.expand(path);
        if project.containers.contains_key(path) {
            remove_containers.insert(path.clone());
        } else if expanded.is_empty() {
            return Err(AppError::not_found(format!("`{path}` is not in the package.")));
        }
        remove_files.extend(expanded);
    }

    let mut occupied: BTreeSet<String> =
        project.files.keys().filter(|path| !remove_files.contains(*path)).cloned().collect();
    let mut result = BulkResult::default();
    let mut writes: Vec<Write> = Vec::new();
    let mut new_containers: BTreeMap<String, Compression> = BTreeMap::new();
    for selected in request.sources.iter().filter(|s| !s.selection.is_empty()) {
        let (_, source) = sources
            .iter()
            .find(|(id, _)| id == &selected.id)
            .ok_or_else(|| AppError::not_found("One of the themes is not open any more."))?;
        let credit = Credit::for_package(source);
        for item in project.plan_copy(source, &selected.selection, None)? {
            let mut path = item.destination;
            if occupied.contains(&path) {
                match request.policy {
                    ConflictPolicy::Skip => {
                        result.skipped.push(path);
                        continue;
                    }
                    ConflictPolicy::Overwrite => result.overwritten.push(path.clone()),
                    ConflictPolicy::Rename => path = paths::copy_name(&path, |p| occupied.contains(p)),
                }
            }
            let (outer, inner) = split_nested(&path);
            let removed = remove_containers.contains(outer);
            if inner.is_some() && (removed || !project.containers.contains_key(outer)) {
                if !removed && (project.files.contains_key(outer) || !project.files_under(outer).is_empty()) {
                    return Err(AppError::conflict(format!("`{outer}` exists but is not a component archive.")));
                }
                let compression = source.containers.get(outer).map_or(Compression::Stored, |c| c.compression);
                new_containers.entry(outer.to_string()).or_insert(compression);
            }
            validate_project_path(&path).map_err(|issue| path_error(&path, issue))?;
            occupied.insert(path.clone());
            writes.push(Write {
                source_id: selected.id.clone(),
                path,
                blob: source.files[&item.source].clone(),
                credit: credit.clone(),
            });
        }
    }

    let titles: BTreeSet<&str> = writes.iter().map(|w| w.credit.title.as_str()).collect();
    let label = match titles.len() {
        0 => "Leave out theme files".to_string(),
        1 => format!("Mix in {}", titles.first().unwrap()),
        n => format!("Mix in {n} themes"),
    };
    let mut taken: BTreeMap<String, Vec<String>> = BTreeMap::new();
    project.transact(&label, |tx| {
        for path in &remove_files {
            tx.set(path, None);
        }
        for name in &remove_containers {
            tx.set_container(name, None);
        }
        for (name, compression) in new_containers {
            let container = Container { original: None, original_children: Vec::new(), compression };
            tx.set_container(&name, Some(Arc::new(container)));
        }
        for write in writes {
            tx.set(&write.path, Some(write.blob));
            tx.set_credit(&write.path, Some(write.credit));
            taken.entry(write.source_id).or_default().push(write.path.clone());
            result.written.push(write.path);
        }
        Ok(())
    })?;
    Ok(Composition { result, taken })
}
