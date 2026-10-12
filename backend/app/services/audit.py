from app.models import AuditEvent


def record(db, actor, action, target, details=None):
    # Only explicit metadata; no passwords, credentials, prompts or document contents.
    db.add(
        AuditEvent(
            organization_id=actor.organization_id,
            actor_id=actor.id,
            actor_name=actor.full_name,
            action=action,
            target=str(target)[:200],
            details=details or {},
        )
    )
