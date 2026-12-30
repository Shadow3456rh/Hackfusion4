use axum::{http::StatusCode, Json};
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::collections::{HashMap, HashSet, VecDeque};

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkOrderNode {
    pub id: String,
    pub status: String,
    pub required: bool,
    #[serde(default)]
    pub depends_on: Vec<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DagEvaluateRequest {
    pub nodes: Vec<WorkOrderNode>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DerivedNodeState {
    pub id: String,
    pub derived_status: String,
    pub blocked_by: Vec<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DagEvaluateResponse {
    pub has_cycle: bool,
    pub cycle_nodes: Vec<String>,
    pub can_close_parent_report: bool,
    pub incomplete_required_ids: Vec<String>,
    pub states: Vec<DerivedNodeState>,
}

pub fn evaluate_dag(req: &DagEvaluateRequest) -> DagEvaluateResponse {
    let status_by_id: HashMap<&str, &str> = req
        .nodes
        .iter()
        .map(|n| (n.id.as_str(), n.status.as_str()))
        .collect();
    let known: HashSet<&str> = req.nodes.iter().map(|n| n.id.as_str()).collect();

    // Kahn's topological sort for cycle detection
    let mut indegree: HashMap<&str, usize> = HashMap::new();
    let mut dependents: HashMap<&str, Vec<&str>> = HashMap::new();
    for n in &req.nodes {
        indegree.entry(n.id.as_str()).or_insert(0);
        for dep in &n.depends_on {
            if !known.contains(dep.as_str()) {
                continue;
            }
            *indegree.entry(n.id.as_str()).or_insert(0) += 1;
            dependents
                .entry(dep.as_str())
                .or_default()
                .push(n.id.as_str());
        }
    }

    let mut queue: VecDeque<&str> = indegree
        .iter()
        .filter_map(|(&id, &deg)| if deg == 0 { Some(id) } else { None })
        .collect();
    let mut visited = 0usize;

    while let Some(u) = queue.pop_front() {
        visited += 1;
        if let Some(nexts) = dependents.get(u) {
            for &v in nexts {
                if let Some(deg) = indegree.get_mut(v) {
                    *deg -= 1;
                    if *deg == 0 {
                        queue.push_back(v);
                    }
                }
            }
        }
    }

    let has_cycle = visited < req.nodes.len();
    let cycle_nodes: Vec<String> = if has_cycle {
        indegree
            .iter()
            .filter_map(|(&id, &deg)| if deg > 0 { Some(id.to_string()) } else { None })
            .collect()
    } else {
        Vec::new()
    };

    let mut incomplete_required_ids = Vec::new();
    let mut states = Vec::with_capacity(req.nodes.len());

    for n in &req.nodes {
        if n.required && n.status != "COMPLETED" {
            incomplete_required_ids.push(n.id.clone());
        }
        let blocked_by: Vec<String> = n
            .depends_on
            .iter()
            .filter(|dep| status_by_id.get(dep.as_str()).copied() != Some("COMPLETED"))
            .cloned()
            .collect();

        let derived_status = match n.status.as_str() {
            "COMPLETED" | "IN_PROGRESS" | "AWAITING_VERIFICATION" | "ESCALATED" => n.status.clone(),
            _ => {
                if blocked_by.is_empty() {
                    "READY".to_string()
                } else {
                    "BLOCKED".to_string()
                }
            }
        };

        states.push(DerivedNodeState {
            id: n.id.clone(),
            derived_status,
            blocked_by,
        });
    }

    DagEvaluateResponse {
        has_cycle,
        cycle_nodes,
        can_close_parent_report: incomplete_required_ids.is_empty() && !has_cycle,
        incomplete_required_ids,
        states,
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TransferRecord {
    pub from_department_id: Option<String>,
    pub to_department_id: String,
    pub had_meaningful_work: bool,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LoopDetectRequest {
    pub history: Vec<TransferRecord>,
    pub proposed_to_department_id: String,
    #[serde(default)]
    pub current_department_id: Option<String>,
    #[serde(default)]
    pub current_has_meaningful_work: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LoopDetectResponse {
    pub loop_detected: bool,
    pub reason: Option<String>,
    pub zero_progress_transfers: usize,
    pub suggested_action: &'static str,
}

pub fn detect_transfer_loop(req: &LoopDetectRequest) -> LoopDetectResponse {
    let zero_progress_transfers = req
        .history
        .iter()
        .filter(|h| !h.had_meaningful_work)
        .count()
        + usize::from(!req.current_has_meaningful_work);

    // 1. Direct unchanged ping-pong: A -> B -> A without meaningful work
    if let Some(last) = req.history.last() {
        if !req.current_has_meaningful_work
            && !last.had_meaningful_work
            && last.from_department_id.as_deref() == Some(req.proposed_to_department_id.as_str())
        {
            return LoopDetectResponse {
                loop_detected: true,
                reason: Some(format!(
                    "Unchanged return transfer loop detected back to department '{}' without meaningful progress.",
                    req.proposed_to_department_id
                )),
                zero_progress_transfers,
                suggested_action: "STOP_AND_ESCALATE_SENIOR",
            };
        }
    }

    // 2. Repeated transfers visiting any department already seen with zero progress
    let mut visited_depts: HashSet<&str> = HashSet::new();
    for h in &req.history {
        if let Some(from) = h.from_department_id.as_deref() {
            visited_depts.insert(from);
        }
        visited_depts.insert(h.to_department_id.as_str());
    }
    if let Some(curr) = req.current_department_id.as_deref() {
        visited_depts.insert(curr);
    }

    if !req.current_has_meaningful_work
        && visited_depts.contains(req.proposed_to_department_id.as_str())
        && !req.history.is_empty()
    {
        return LoopDetectResponse {
            loop_detected: true,
            reason: Some(format!(
                "Cyclic department revisit to '{}' detected without meaningful work.",
                req.proposed_to_department_id
            )),
            zero_progress_transfers,
            suggested_action: "STOP_AND_ESCALATE_SENIOR",
        };
    }

    // 3. Too many zero-progress transfers overall (>= 3)
    if zero_progress_transfers >= 3 {
        return LoopDetectResponse {
            loop_detected: true,
            reason: Some(format!(
                "{zero_progress_transfers} transfers attempted without meaningful progress."
            )),
            zero_progress_transfers,
            suggested_action: "STOP_AND_ESCALATE_SENIOR",
        };
    }

    LoopDetectResponse {
        loop_detected: false,
        reason: None,
        zero_progress_transfers,
        suggested_action: "ALLOW_TRANSFER",
    }
}

pub async fn dag_evaluate_handler(
    Json(req): Json<DagEvaluateRequest>,
) -> (StatusCode, Json<serde_json::Value>) {
    let res = evaluate_dag(&req);
    (StatusCode::OK, Json(json!(res)))
}

pub async fn loop_detect_handler(
    Json(req): Json<LoopDetectRequest>,
) -> (StatusCode, Json<serde_json::Value>) {
    let res = detect_transfer_loop(&req);
    (StatusCode::OK, Json(json!(res)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_cycle_and_unlocks_ready_tasks() {
        let ok = evaluate_dag(&DagEvaluateRequest {
            nodes: vec![
                WorkOrderNode { id: "A".into(), status: "COMPLETED".into(), required: true, depends_on: vec![] },
                WorkOrderNode { id: "B".into(), status: "PENDING".into(), required: true, depends_on: vec!["A".into()] },
                WorkOrderNode { id: "C".into(), status: "PENDING".into(), required: true, depends_on: vec!["B".into()] },
            ],
        });
        assert!(!ok.has_cycle);
        assert!(!ok.can_close_parent_report);
        assert_eq!(ok.states[1].derived_status, "READY");
        assert_eq!(ok.states[2].derived_status, "BLOCKED");

        let cyc = evaluate_dag(&DagEvaluateRequest {
            nodes: vec![
                WorkOrderNode { id: "A".into(), status: "PENDING".into(), required: true, depends_on: vec!["B".into()] },
                WorkOrderNode { id: "B".into(), status: "PENDING".into(), required: true, depends_on: vec!["A".into()] },
            ],
        });
        assert!(cyc.has_cycle);
        assert!(!cyc.can_close_parent_report);
    }

    #[test]
    fn stops_ping_pong_transfer_loop() {
        let loop_res = detect_transfer_loop(&LoopDetectRequest {
            history: vec![TransferRecord {
                from_department_id: Some("D001".into()),
                to_department_id: "D002".into(),
                had_meaningful_work: false,
            }],
            proposed_to_department_id: "D001".into(),
            current_department_id: Some("D002".into()),
            current_has_meaningful_work: false,
        });
        assert!(loop_res.loop_detected);
        assert_eq!(loop_res.suggested_action, "STOP_AND_ESCALATE_SENIOR");
    }
}
