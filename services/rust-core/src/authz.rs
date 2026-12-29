use axum::{http::StatusCode, Json};
use serde::{Deserialize, Serialize};
use serde_json::json;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AppRole {
    Citizen,
    Officer,
    Admin,
    SuperAdmin,
}

impl AppRole {
    pub fn parse_loose(raw: &str) -> Self {
        match raw.trim().to_ascii_lowercase().as_str() {
            "super_admin" | "superadmin" => Self::SuperAdmin,
            "admin" => Self::Admin,
            "officer" => Self::Officer,
            _ => Self::Citizen,
        }
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthzCheckRequest {
    pub role: String,
    pub is_active: bool,
    pub user_id: String,
    pub action: String,
    #[serde(default)]
    pub department_id: Option<String>,
    #[serde(default)]
    pub resource_owner_id: Option<String>,
    #[serde(default)]
    pub assigned_officer_id: Option<String>,
    #[serde(default)]
    pub work_order_officer_id: Option<String>,
    #[serde(default)]
    pub resource_department_id: Option<String>,
    #[serde(default)]
    pub sensitive: bool,
    #[serde(default)]
    pub evidence_submitted_by_user_id: Option<String>,
    #[serde(default)]
    pub current_status: Option<String>,
    #[serde(default)]
    pub target_status: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthzCheckResponse {
    pub allowed: bool,
    pub normalized_role: AppRole,
    pub reason: String,
}

pub fn evaluate_permission(req: &AuthzCheckRequest) -> AuthzCheckResponse {
    let role = AppRole::parse_loose(&req.role);

    if !req.is_active {
        return AuthzCheckResponse {
            allowed: false,
            normalized_role: role,
            reason: "Account is deactivated".to_string(),
        };
    }

    let action = req.action.trim().to_ascii_lowercase();

    // Never allow anyone to approve their own submitted repair evidence
    if action == "approve_repair_evidence"
        && req
            .evidence_submitted_by_user_id
            .as_deref()
            .is_some_and(|s| s == req.user_id)
    {
        return AuthzCheckResponse {
            allowed: false,
            normalized_role: role,
            reason: "Officers and reviewers cannot approve their own submitted evidence".to_string(),
        };
    }

    // Never allow auto-close on sensitive categories
    if action == "auto_resolve" && req.sensitive {
        return AuthzCheckResponse {
            allowed: false,
            normalized_role: role,
            reason: "Sensitive grievances require human verification".to_string(),
        };
    }

    // Super Admin exclusive governance actions
    if matches!(
        action.as_str(),
        "policy_publish"
            | "policy_rollback"
            | "policy_validate"
            | "policy_audit"
            | "sla_console"
            | "sla_sweep"
            | "admin_account_manage"
            | "clock_simulate"
            | "demo_controls"
    ) {
        let allowed = role == AppRole::SuperAdmin;
        return AuthzCheckResponse {
            allowed,
            normalized_role: role,
            reason: if allowed {
                "Authorized as super_admin".to_string()
            } else {
                format!("Action '{action}' requires super_admin role")
            },
        };
    }

    // Operational Admin + Super Admin actions
    if matches!(
        action.as_str(),
        "dashboard_view"
            | "report_assign"
            | "report_reassign"
            | "report_registry_view"
            | "human_review"
            | "approve_repair_evidence"
            | "work_order_manage"
            | "inspection_approve"
            | "policy_versions_view"
    ) {
        let allowed = matches!(role, AppRole::Admin | AppRole::SuperAdmin);
        return AuthzCheckResponse {
            allowed,
            normalized_role: role,
            reason: if allowed {
                "Authorized for operational administration".to_string()
            } else {
                format!("Action '{action}' requires admin or super_admin role")
            },
        };
    }

    // Resource-scoped report actions
    if matches!(
        action.as_str(),
        "report_view" | "report_update_progress" | "repair_evidence_submit" | "request_info"
    ) {
        return match role {
            AppRole::SuperAdmin | AppRole::Admin => AuthzCheckResponse {
                allowed: true,
                normalized_role: role,
                reason: "Authorized by admin/super_admin role".to_string(),
            },
            AppRole::Officer => {
                let assigned = req.assigned_officer_id.as_deref() == Some(req.user_id.as_str())
                    || req.work_order_officer_id.as_deref() == Some(req.user_id.as_str());
                // Disallow terminal closure / deletion by officer directly
                if action == "report_update_progress"
                    && req
                        .target_status
                        .as_deref()
                        .is_some_and(|s| matches!(s, "CLOSED" | "REJECTED"))
                {
                    return AuthzCheckResponse {
                        allowed: false,
                        normalized_role: role,
                        reason: "Officers cannot close or reject grievances directly; submit for verification".to_string(),
                    };
                }
                AuthzCheckResponse {
                    allowed: assigned,
                    normalized_role: role,
                    reason: if assigned {
                        "Authorized by active assignment".to_string()
                    } else {
                        "Officer is not actively assigned to this report or work order".to_string()
                    },
                }
            }
            AppRole::Citizen => {
                if action != "report_view" {
                    return AuthzCheckResponse {
                        allowed: false,
                        normalized_role: role,
                        reason: "Citizens cannot perform staff actions".to_string(),
                    };
                }
                let owns = req.resource_owner_id.as_deref() == Some(req.user_id.as_str());
                AuthzCheckResponse {
                    allowed: owns,
                    normalized_role: role,
                    reason: if owns {
                        "Authorized by report ownership".to_string()
                    } else {
                        "Citizen does not own this report".to_string()
                    },
                }
            }
        };
    }

    // Citizen reply / dispute / confirm
    if matches!(
        action.as_str(),
        "citizen_reply" | "citizen_confirm" | "citizen_dispute"
    ) {
        let owns = req.resource_owner_id.as_deref() == Some(req.user_id.as_str());
        let allowed = owns || matches!(role, AppRole::Admin | AppRole::SuperAdmin);
        return AuthzCheckResponse {
            allowed,
            normalized_role: role,
            reason: if allowed {
                "Authorized".to_string()
            } else {
                "Only the report owner or an admin can perform this action".to_string()
            },
        };
    }

    // Fail closed for unknown actions
    AuthzCheckResponse {
        allowed: false,
        normalized_role: role,
        reason: format!("Unknown or restricted action '{action}'"),
    }
}

pub async fn authz_check_handler(
    Json(req): Json<AuthzCheckRequest>,
) -> (StatusCode, Json<serde_json::Value>) {
    let result = evaluate_permission(&req);
    (StatusCode::OK, Json(json!(result)))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn base_req(role: &str, action: &str) -> AuthzCheckRequest {
        AuthzCheckRequest {
            role: role.to_string(),
            is_active: true,
            user_id: "user-1".to_string(),
            action: action.to_string(),
            department_id: None,
            resource_owner_id: None,
            assigned_officer_id: None,
            work_order_officer_id: None,
            resource_department_id: None,
            sensitive: false,
            evidence_submitted_by_user_id: None,
            current_status: None,
            target_status: None,
        }
    }

    #[test]
    fn enforces_four_role_matrix_and_fail_closed() {
        assert!(evaluate_permission(&base_req("super_admin", "sla_console")).allowed);
        assert!(!evaluate_permission(&base_req("admin", "sla_console")).allowed);
        assert!(!evaluate_permission(&base_req("officer", "sla_console")).allowed);
        assert!(!evaluate_permission(&base_req("citizen", "sla_console")).allowed);

        assert!(evaluate_permission(&base_req("superadmin", "admin_account_manage")).allowed);
        assert!(!evaluate_permission(&base_req("admin", "admin_account_manage")).allowed);

        assert!(evaluate_permission(&base_req("admin", "report_assign")).allowed);
        assert!(!evaluate_permission(&base_req("officer", "report_assign")).allowed);

        let mut officer_assigned = base_req("officer", "report_update_progress");
        officer_assigned.assigned_officer_id = Some("user-1".to_string());
        assert!(evaluate_permission(&officer_assigned).allowed);

        let mut officer_unassigned = base_req("officer", "report_view");
        officer_unassigned.assigned_officer_id = Some("other-officer".to_string());
        assert!(!evaluate_permission(&officer_unassigned).allowed);

        let mut deactivated = base_req("super_admin", "sla_console");
        deactivated.is_active = false;
        assert!(!evaluate_permission(&deactivated).allowed);

        let mut self_approve = base_req("admin", "approve_repair_evidence");
        self_approve.evidence_submitted_by_user_id = Some("user-1".to_string());
        assert!(!evaluate_permission(&self_approve).allowed);
    }
}
