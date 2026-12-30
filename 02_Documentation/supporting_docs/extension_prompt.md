# MASTER IMPLEMENTATION PROMPT — CIVITAS LENS
## HackFusion 4.0 | Extension 01: Live Policy and Schema Changes

Act as a senior full-stack engineer, system architect, database engineer and AI workflow engineer. Your task is to integrate **Extension 01 — Live Policy and Schema Changes** into our existing Civitas Lens application.

This is an implementation task, not a UI-only task. You must inspect the existing repository, understand its architecture, and implement the complete functionality while preserving all existing working features.

Do not rebuild the project from scratch.

---

# 1. PROJECT CONTEXT

**Project:** Civitas Lens — Where Every Voice Shapes the City.

Civitas Lens is an AI-powered, multilingual civic grievance reporting and municipal operations platform.

Citizens can report issues such as:
- Potholes and damaged roads.
- Garbage accumulation.
- Drainage and sewage problems.
- Water pipeline leakage.
- Streetlight failures.
- Unsafe public infrastructure.

The system processes complaints, identifies their category, extracts relevant information, assigns departments, manages deadlines and allows citizens to track their grievances.

The existing application already has authentication and two roles:

- Admin
- User

The existing application also contains an SLA monitoring panel.

Before making changes, inspect the entire existing repository, authentication system, database schema, API routes, existing dashboards, grievance lifecycle and SLA implementation.

Understand the current architecture before deciding how to integrate this extension.

---

# 2. OBJECTIVE OF EXTENSION 01

Implement a fully functional **Live Policy and Schema Management System**.

The main requirement is that authorized administrators can modify grievance policies and complaint schemas while the application is running, without modifying source code, restarting the server or redeploying the application.

The changes must immediately affect:
1. New grievances.
2. Existing open grievances.
3. Department assignment.
4. SLA deadlines.
5. Mandatory complaint information.
6. Citizen follow-up questions.
7. Officer dashboards and operational workflows.

The system must support policy updates in sequence from V2 through V4.

If an update is invalid, explain the error and retain the previously active policy.

Applying the same update twice must never create a duplicate work order.

These are mandatory requirements, not optional enhancements.

---

# 3. ROLE AND ACCESS CONTROL ARCHITECTURE

Introduce a three-role architecture.

### A. SUPERADMIN

Superadmin is the highest-privileged system administrator.

Responsibilities:
- Create and manage grievance policies.
- Modify department assignments.
- Configure SLA deadlines.
- Add, remove and modify mandatory complaint fields.
- Publish new policy versions.
- View active and historical policy versions.
- Review policy change history.
- View audit logs.
- Roll back to a previous valid policy where appropriate.
- Monitor policy application across existing grievances.

The existing Admin role must be audited first.

If Admin is currently the highest-privileged role, introduce Superadmin as its new designation through a safe migration. Preserve existing administrator accounts and their access.

Do not accidentally promote ordinary users or grant unrestricted privileges to all accounts.

### B. OFFICER

Officers are responsible for operational grievance handling.

They can:
- View active grievance policies.
- View department-specific rules.
- View current SLA requirements.
- View mandatory complaint information.
- Process assigned grievances.
- Update task progress and grievance status according to their permissions.
- Submit repair evidence.
- View policy changes relevant to their department.

They cannot:
- Create policies.
- Edit policies.
- Modify SLA configurations.
- Change mandatory complaint fields.
- Publish policy versions.
- Roll back policies.
- Access Superadmin-only configuration endpoints.

Policy information must be strictly read-only for officers.

Do not rely only on hiding edit buttons. Enforce permissions on the backend.

### C. CITIZEN

The existing User role should continue to serve citizens unless the repository establishes a different mapping.

Citizens can:
- Submit grievances.
- Provide additional information when requested.
- View their own grievance details.
- Track grievance status.
- See relevant deadlines and department information.
- Receive notifications when additional information is required.

Citizens must not have policy management access.

### ROLE PERMISSION RULE

Implement server-side role-based access control.

Every policy modification, publishing, rollback and schema modification must verify the authenticated user's role on the server.

An Officer or Citizen must receive an appropriate unauthorized response if they attempt to call a protected endpoint directly.

Preserve existing authentication and session handling.

---

# 4. SUPERADMIN POLICY MANAGEMENT PANEL

Create a dedicated section named:

**Policy & Configuration**

This should be accessible only to Superadmin accounts.

Integrate it into the existing administrative interface rather than creating an unrelated standalone application.

The panel should contain the following sections.

### A. Policy Overview

Display:
- Currently active policy version.
- Last updated date and time.
- Number of active grievance categories.
- Number of configured departments.
- Number of active SLA rules.
- Number of mandatory fields.
- Policy publication status.

### B. Department Assignment Rules

Allow Superadmin to configure which department handles each grievance category.

Example:

| Grievance Category | Assigned Department |
|---|---|
| Pothole | Road Inspection |
| Water Leakage | Water Supply |
| Streetlight Failure | Electricity |
| Garbage Overflow | Sanitation |
| Drainage Issue | Drainage Department |

These are illustrative defaults. Inspect the existing project data and preserve its actual categories and departments wherever available.

Superadmin should be able to modify department assignments without changing application source code.

### C. SLA Configuration

Allow Superadmin to configure resolution deadlines for each grievance category.

Example:

| Category | Department | SLA |
|---|---|---|
| Pothole | Road Inspection | 4 days |
| Water Leakage | Water Supply | 2 days |
| Streetlight Failure | Electricity | 3 days |
| Garbage Overflow | Sanitation | 2 days |

These are sample values, not mandatory policy values.

The existing SLA monitoring functionality must consume the active policy configuration.

Do not create a separate, disconnected SLA system.

### D. Complaint Schema Builder

Allow Superadmin to manage the fields required for each grievance category.

Support:
- Field name.
- Field label.
- Field type.
- Required or optional status.
- Validation rules.
- Help text.
- Display order.
- Active or inactive status.

Support appropriate field types such as:
- Text.
- Number.
- Date.
- Dropdown.
- Location.
- Boolean.

The schema should determine which additional information must be collected from citizens.

The complaint form must dynamically reflect the currently active schema.

Do not hardcode category-specific mandatory fields in the frontend.

### E. Policy Version History

Create a version history interface.

Display:
- Version identifier.
- Previous version.
- Updated version.
- Changes made.
- Published by.
- Publication timestamp.
- Publication status.
- Validation result.

Support the required sequence:

V1 → V2 → V3 → V4

Every successful publication must create a new immutable version.

Do not overwrite previous versions.

### F. Policy Audit Logs

Maintain an audit trail for:
- Policy creation.
- Policy modification.
- Schema modification.
- Publication.
- Failed publication.
- Rollback.
- User identity.
- Timestamp.
- Previous and new values.
- Reason for the change.

Audit records must not be editable through ordinary application interfaces.

---

# 5. LIVE POLICY UPDATE ENGINE

This is the core of the extension.

Implement a backend-driven policy configuration system.

Policies must be stored in the database or an appropriate persistent configuration store.

Do not use frontend constants, hardcoded JSON files or environment variables as the active policy source.

The application must dynamically load the active policy configuration.

When Superadmin publishes a valid policy:

1. Authenticate the Superadmin.
2. Validate the proposed changes.
3. Validate the expected version sequence.
4. Check all required fields and references.
5. Create a new immutable policy version.
6. Activate the new version atomically.
7. Update affected open grievances.
8. Identify missing mandatory information.
9. Trigger citizen follow-up where necessary.
10. Update relevant officer dashboards.
11. Record all changes in the audit log.

The new policy must become effective without restarting the application.

Use appropriate cache invalidation or event-based configuration refresh if the existing architecture requires it.

Do not allow different application instances to continue using stale active policy configurations.

---

# 6. EXISTING GRIEVANCE MIGRATION

This requirement is extremely important.

When a policy changes, existing open grievances must be evaluated against the new policy.

Example:

### Initial situation — V1

A citizen reports a pothole.

- Grievance ID: CL-1024
- Department: Public Works
- SLA: 5 days
- Submission date: 10 December
- Required fields: Category, description, location.

The complaint is already assigned to an officer.

### Superadmin publishes V2

The new policy changes:

- Department: Road Inspection.
- SLA: 4 days.
- New mandatory field: Nearest Landmark.

### Expected system behaviour

For the existing grievance:

1. Keep the original grievance ID: CL-1024.
2. Preserve the original submission date.
3. Preserve the complete complaint history.
4. Reassign the grievance to Road Inspection.
5. Recalculate the deadline using the original submission date and the new four-day SLA.
6. Do not reset the deadline to four days from the policy publication date.
7. Check whether the nearest landmark is already available.
8. If missing, request only the nearest landmark from the citizen.
9. Preserve all previously submitted information.
10. Notify the relevant officer about the updated assignment and policy.

If the original deadline has already passed, do not silently treat the complaint as a fresh case. Preserve its original age and overdue history.

### Important implementation requirements

- Do not create a new grievance.
- Do not generate a new tracking ID.
- Do not delete existing evidence.
- Do not erase previous department assignments.
- Do not reset original submission timestamps.
- Do not silently discard existing workflow history.
- Maintain the policy version applied to each grievance.

Store policy application history so the system can explain which version affected a grievance and what changed.

---

# 7. DYNAMIC CITIZEN FOLLOW-UP SYSTEM

The complaint form and follow-up mechanism must be connected to the active schema.

Example:

Under V1, a pothole complaint requires:
- Category.
- Description.
- Location.

Under V2, the nearest landmark becomes mandatory.

If a citizen has already submitted a grievance under V1 and the landmark is missing, the system should ask:

"Your complaint is still active. Could you provide the nearest landmark to help the Road Inspection team locate the issue?"

The system must:
- Identify missing mandatory fields.
- Ask only for missing information.
- Preserve the original complaint.
- Save the citizen's response against the existing grievance.
- Validate the response.
- Update the grievance without generating a new reference number.

For new grievances, use the currently active schema immediately.

Do not make citizens restart the reporting process.

Integrate this with the existing multilingual conversational intake system wherever possible.

---

# 8. POLICY VALIDATION AND FAILURE HANDLING

Never activate an invalid policy.

Implement validation for:

- Missing policy version.
- Incorrect version sequence.
- Invalid department references.
- Invalid SLA values.
- Duplicate or conflicting fields.
- Unsupported field types.
- Missing required configuration.
- Invalid category mappings.
- Malformed policy data.

If V3 contains an error:

- Reject V3.
- Explain the validation error to Superadmin.
- Keep V2 active.
- Do not partially apply changes.
- Do not modify existing grievances using the invalid update.
- Record the failed attempt in the audit log.

Implement atomic publication using database transactions or equivalent safe mechanisms.

The previous valid policy must remain available throughout the update process.

---

# 9. VERSION ORDER AND IDEMPOTENCY

The challenge explicitly requires updates in order from V2 through V4.

Implement version validation.

Example:

- V1 is the initial active policy.
- V2 can be applied after V1.
- V3 can be applied after V2.
- V4 can be applied after V3.

Reject an out-of-order update.

Prevent duplicate application of the same update.

Use unique version identifiers, update identifiers or idempotency keys.

If the same update is submitted twice:
- Do not create another policy version.
- Do not create another work order.
- Do not duplicate department assignments.
- Do not send duplicate follow-up requests.
- Return the existing application result where appropriate.

---

# 10. OFFICER DASHBOARD INTEGRATION

Officers must be able to see the effects of live policy updates.

Add a read-only section such as:

**Active Department Policies**

Display:
- Assigned department.
- Current SLA.
- Required complaint information.
- Active policy version.
- Last updated timestamp.

When a policy changes:
- Display updated department assignments.
- Display updated deadlines.
- Show newly required information.
- Notify affected officers.
- Clearly indicate that the policy was updated by Superadmin.

Officers must not have editing controls.

The backend must enforce this restriction even if someone manipulates the frontend.

---

# 11. DATABASE AND BACKEND REQUIREMENTS

First inspect the existing database and ORM.

Extend the existing data model instead of replacing it.

Design appropriate entities for:

- Users and roles.
- Policy configurations.
- Policy versions.
- Policy update records.
- Complaint schemas.
- Schema fields.
- Department assignments.
- SLA rules.
- Grievance policy application history.
- Missing information requests.
- Audit logs.

Reuse existing grievance, department, user and SLA tables wherever appropriate.

Maintain referential integrity.

Add migrations safely.

Do not delete or reset existing production or development data.

If the project already uses Supabase PostgreSQL and Prisma, integrate with that existing setup instead of introducing another database.

All protected operations must be authenticated and authorized on the backend.

---

# 12. INTEGRATION WITH THE EXISTING SLA PANEL

The existing SLA panel must remain functional.

Do not replace it with a separate policy dashboard.

Separate the responsibilities:

**Policy Management**
- Defines SLA rules.
- Changes deadlines.
- Controls department assignments.
- Publishes configuration versions.

**SLA Monitoring**
- Displays active deadlines.
- Tracks overdue grievances.
- Monitors resolution progress.
- Identifies potential SLA breaches.

The SLA monitoring panel must always use the currently applicable grievance policy and its stored deadline.

Preserve historical SLA information when policies change.

Do not let a policy update erase previous deadline records or escalation history.

---

# 13. USER INTERFACE AND DESIGN REQUIREMENTS

Maintain the existing Civitas Lens design system.

The interface should remain:
- Modern.
- Professional.
- Clean.
- Responsive.
- Accessible.
- Consistent with the existing dashboard.

Use the established Civitas Lens colour direction:

- Midnight Navy: #102B4E
- Light Blue: #EAF3FF
- Teal: #087F83
- Emerald Green: #119B78
- Muted Orange: #F28A35
- Background: #F5F8FC
- White: #FFFFFF

Use navy for administrative navigation, headings and important controls.

Use light blue for information panels.

Use green for successfully published policies.

Use orange for important actions and warnings.

Do not unnecessarily redesign existing Citizen or Officer dashboards.

Create an intuitive Superadmin experience with clear confirmation dialogs before publishing or rolling back a policy.

---

# 14. MANDATORY DEMONSTRATION AND TESTING

The implementation is not complete until the following scenarios work.

### TEST 1 — Role Permissions

- Login as Superadmin.
- Open Policy & Configuration.
- Edit an SLA rule.
- Publish the policy.
- Login as Officer.
- Verify that the policy is visible but cannot be edited.
- Attempt direct API modification as Officer.
- Verify that the server rejects the request.

### TEST 2 — Live Policy Update

- Start the application.
- Create an open pothole grievance under V1.
- Publish V2 without restarting the application.
- Verify that the department changes.
- Verify that the deadline changes.
- Verify that the newly mandatory landmark field is requested if missing.
- Confirm that the original grievance ID remains unchanged.

### TEST 3 — Original Submission Date

- Create a grievance under V1.
- Advance the simulated date.
- Publish a policy with a shorter SLA.
- Verify that the deadline is calculated from the original submission date, not the publication date.

### TEST 4 — New Grievances

- Publish V2.
- Create a new pothole complaint.
- Verify that the new department, SLA and mandatory fields are applied immediately.

### TEST 5 — Invalid Update

- Keep V2 active.
- Submit an invalid V3 update.
- Verify that the system rejects it.
- Verify that V2 remains active.
- Verify that no partial changes reach existing grievances.

### TEST 6 — Duplicate Update

- Submit the same valid policy update twice.
- Verify that only one policy version is created.
- Verify that no duplicate work orders or follow-up requests are generated.

### TEST 7 — Version Sequence

- Attempt to apply V4 before V3.
- Verify that the system rejects the update and explains the expected sequence.

### TEST 8 — Policy History

- Publish multiple versions.
- Verify that the complete history is retained.
- Verify that previous versions remain accessible.
- Verify that audit records identify the administrator and changes.

---

# 15. IMPLEMENTATION RULES

Follow these rules throughout development:

1. Inspect the existing repository before modifying files.
2. Identify the current authentication and authorization implementation.
3. Identify existing Admin and User role handling.
4. Identify existing grievance, department and SLA data models.
5. Reuse existing services and components wherever possible.
6. Do not create duplicate APIs or database entities unnecessarily.
7. Do not replace existing working functionality.
8. Do not use mock data as a substitute for real backend functionality.
9. Do not implement a UI that only simulates policy publication.
10. Do not hardcode active policies in frontend code.
11. Do not expose Superadmin operations to Officer or Citizen accounts.
12. Do not break existing complaint submission or tracking workflows.
13. Do not introduce unnecessary dependencies.
14. Add proper validation, error handling and loading states.
15. Add automated tests for authorization, policy publication, versioning and existing grievance updates.
16. Ensure all changes are persistent across application restarts.
17. Do not claim a feature is complete unless its backend and frontend behaviour have been tested.

If the supplied V2, V3 and V4 update definitions exist in the repository, locate and use those exact updates in their required order.

Do not invent or substitute the challenge's update definitions.

If the actual update definitions are missing, clearly identify this dependency and build the versioned policy engine without fabricating the supplied update contents.

---

# 16. FINAL DELIVERABLES

At the end of implementation, provide:

1. Summary of the existing architecture discovered.
2. Explanation of the new role hierarchy.
3. Database schema changes and migrations.
4. New and modified API routes.
5. Superadmin Policy & Configuration panel.
6. Officer read-only policy view.
7. Dynamic complaint schema integration.
8. Live policy update engine.
9. Existing grievance migration logic.
10. Version control and audit logs.
11. Automated test results.
12. Exact instructions for running and demonstrating Extension 01.
13. List of any incomplete requirements or known limitations.

Include the exact files created and modified.

Do not merely provide an implementation plan. Implement the functionality in the existing repository.

---

# FINAL ACCEPTANCE CRITERIA

Extension 01 will be considered successfully integrated only when:

- Superadmin can manage policies and complaint schemas.
- Officers can view policies but cannot modify them.
- Citizens continue using the grievance reporting system normally.
- Policies can be updated without restarting or redeploying the application.
- New grievances immediately follow the latest active policy.
- Existing open grievances retain their original ID and history.
- Existing deadlines are recalculated from original submission dates.
- Citizens are asked only for missing mandatory information.
- Invalid policy updates leave the previous policy active.
- V2, V3 and V4 are applied in the correct order.
- Duplicate updates do not create duplicate work orders.
- The existing SLA monitoring panel remains integrated and functional.

**Build this as a genuine production-quality extension to Civitas Lens, not a prototype or a collection of disconnected UI screens.**

Prioritize correctness, data integrity, authorization, reliability and compatibility with the existing application.