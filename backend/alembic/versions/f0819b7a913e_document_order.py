"""Preserve original fragment order.
Revision ID: f0819b7a913e
Revises: e2842a9b7002
"""

import sqlalchemy as sa

from alembic import op

revision = "f0819b7a913e"
down_revision = "e2842a9b7002"
branch_labels = depends_on = None


def upgrade():
    op.add_column(
        "document_chunks", sa.Column("ordinal", sa.Integer(), nullable=False, server_default="0")
    )
    op.execute(
        "UPDATE document_chunks c SET ordinal=q.n FROM (SELECT id, row_number() OVER(PARTITION BY document_id ORDER BY created_at,id)-1 AS n FROM document_chunks) q WHERE q.id=c.id"
    )


def downgrade():
    op.drop_column("document_chunks", "ordinal")
