import uuid

from sqlalchemy import (
    JSON,
    BigInteger,
    Boolean,
    Column,
    Date,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    Sequence,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import deferred, relationship
from sqlalchemy.sql import func

from database import Base


class User(Base):
    __tablename__ = "users"

    id = Column(String, primary_key=True, default=lambda: str(uuid.uuid4()), index=True)
    mobile_number = Column(String, nullable=False, unique=True, index=True)
    password_hash = Column(String, nullable=False)
    is_mobile_verified = Column(Boolean, default=False, nullable=False)
    has_set_vault = Column(Boolean, default=False, nullable=False, server_default="false")
    encrypted_master_seed = Column(String, nullable=True)
    # Hash of the master seed, so recovery can tell a mistyped phrase from the real one.
    seed_verifier = Column(String, nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    notes = relationship("Note", back_populates="user", cascade="all, delete-orphan")
    canvases = relationship("Canvas", back_populates="user", cascade="all, delete-orphan")
    feedbacks = relationship("Feedback", back_populates="user", cascade="all, delete-orphan")


class OtpSession(Base):
    __tablename__ = "otp_sessions"

    id = Column(String, primary_key=True, default=lambda: str(uuid.uuid4()), index=True)
    mobile_number = Column(String, nullable=False, unique=True, index=True)
    session_id = Column(String, nullable=False)
    purpose = Column(String, nullable=False, default="signup")
    created_at = Column(DateTime(timezone=True), server_default=func.now())


class Note(Base):
    __tablename__ = "notes"

    id = Column(String, primary_key=True, default=lambda: str(uuid.uuid4()), index=True)
    user_id = Column(String, ForeignKey("users.id", ondelete="CASCADE"), nullable=True, index=True)
    title = Column(String, index=True)
    content = Column(String, nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())
    scheduled_date = Column(Date, nullable=True, index=True)
    scheduled_time = Column(String, nullable=True)
    end_date = Column(Date, nullable=True)
    status = Column(String, nullable=True, default=None)
    recurrence_rule = Column(String, nullable=True)
    recurrence_interval = Column(Integer, default=1)
    recurrence_end_date = Column(Date, nullable=True)
    parent_note_id = Column(String, ForeignKey("notes.id", ondelete="SET NULL"), nullable=True, index=True)
    canvas_only = Column(Boolean, nullable=False, default=False, server_default="false")
    # Bumped whenever title or content change; offline sync uses it to spot edits made elsewhere.
    content_version = Column(Integer, nullable=False, default=1, server_default="1")
    # Sync client id of the device behind the latest title/content change (NULL for plain API writes).
    content_writer = Column(String, nullable=True)
    # Ids of this note's tags. An id whose tag no longer exists is ignored by clients.
    tag_ids = Column(JSON, nullable=False, default=list, server_default="[]")
    pinned = Column(Boolean, nullable=False, default=False, server_default="false")

    user = relationship("User", back_populates="notes")
    # Oldest placement first, so canvas_name is stable when a note sits on several canvases.
    canvas_nodes = relationship("CanvasNode", back_populates="note", order_by="CanvasNode.created_at")
    occurrences = relationship("TaskOccurrence", back_populates="note", cascade="all, delete-orphan")

    @property
    def canvas_name(self):
        if self.canvas_nodes and self.canvas_nodes[0].canvas:
            return self.canvas_nodes[0].canvas.name
        return None


class TaskOccurrence(Base):
    __tablename__ = "task_occurrences"

    id = Column(String, primary_key=True, default=lambda: str(uuid.uuid4()), index=True)
    note_id = Column(String, ForeignKey("notes.id", ondelete="CASCADE"), nullable=False)
    occurrence_date = Column(Date, nullable=False, index=True)
    status = Column(String, default="todo")
    skipped = Column(Boolean, default=False)

    note = relationship("Note", back_populates="occurrences")

    __table_args__ = (
        UniqueConstraint("note_id", "occurrence_date", name="uq_note_occurrence_date"),
    )


class Tag(Base):
    __tablename__ = "tags"

    id = Column(String, primary_key=True, default=lambda: str(uuid.uuid4()))
    user_id = Column(String, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    # Encrypted by the client, like note titles.
    name = Column(String, nullable=False)
    color = Column(String, nullable=False, default="blue", server_default="blue")
    created_at = Column(DateTime(timezone=True), server_default=func.now())


class Canvas(Base):
    __tablename__ = "canvases"

    id = Column(String, primary_key=True, default=lambda: str(uuid.uuid4()), index=True)
    user_id = Column(String, ForeignKey("users.id", ondelete="CASCADE"), nullable=True, index=True)
    name = Column(String, nullable=False)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    user = relationship("User", back_populates="canvases")
    nodes = relationship("CanvasNode", back_populates="canvas", cascade="all, delete-orphan")


class CanvasNode(Base):
    __tablename__ = "canvas_nodes"

    id = Column(String, primary_key=True, default=lambda: str(uuid.uuid4()), index=True)
    canvas_id = Column(String, ForeignKey("canvases.id", ondelete="CASCADE"), nullable=False)
    note_id = Column(String, ForeignKey("notes.id", ondelete="CASCADE"), nullable=False)
    position_x = Column(Float, default=0.0)
    position_y = Column(Float, default=0.0)
    # Placed automatically because the note's parent is on this canvas; removed again on detach.
    mirrored = Column(Boolean, nullable=False, default=False, server_default="false")
    created_at = Column(DateTime(timezone=True), server_default=func.now())

    canvas = relationship("Canvas", back_populates="nodes")
    note = relationship("Note", back_populates="canvas_nodes")


class AppliedSyncOp(Base):
    """Offline sync operations already applied, so a retried push doesn't apply them twice."""

    __tablename__ = "applied_sync_ops"

    op_id = Column(String, primary_key=True)
    user_id = Column(String, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    result = Column(String, nullable=False)
    created_at = Column(DateTime(timezone=True), server_default=func.now())


class Feedback(Base):
    __tablename__ = "feedbacks"

    id = Column(String, primary_key=True, default=lambda: str(uuid.uuid4()), index=True)
    user_id = Column(String, ForeignKey("users.id", ondelete="CASCADE"), nullable=True, index=True)
    title = Column(String, index=True)
    content = Column(String, nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), onupdate=func.now())

    user = relationship("User", back_populates="feedbacks")


# Shared by every user's Hisab rows. Clients pull "everything after seq N", so each write takes
# the next value; crud._lock_hisab keeps a user's seq order equal to commit order.
HISAB_RECORD_SEQ = Sequence("hisab_record_seq", metadata=Base.metadata)


class HisabRecord(Base):
    """One encrypted Hisab record (account, entry, trade, ...). The server never sees inside `data`."""

    __tablename__ = "hisab_records"

    id = Column(String, primary_key=True)
    user_id = Column(String, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    kind = Column(String, nullable=False)
    # 'v1:<base64 iv+ciphertext>' of the record's JSON; '' once deleted.
    data = Column(Text, nullable=False, default="")
    version = Column(Integer, nullable=False, default=1)
    # Sync client id of the device behind the latest write.
    writer = Column(String, nullable=True)
    deleted = Column(Boolean, nullable=False, default=False, server_default="false")
    seq = Column(BigInteger, nullable=False)
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    __table_args__ = (Index("ix_hisab_records_user_seq", "user_id", "seq"),)


# Orders every write to `pages`, the way HISAB_RECORD_SEQ does for Hisab.
PAGES_SEQ = Sequence("pages_seq", metadata=Base.metadata)


class Page(Base):
    """A page or folder of the Notes section (`notes` is the Task app's table).

    Both parts are encrypted by the client, so the server can't tell a page from a folder. They are
    versioned separately: renaming a page doesn't conflict with, or resend, its content.
    """

    __tablename__ = "pages"

    id = Column(String, primary_key=True)
    user_id = Column(String, ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    # 'v1:...' of the title, folder, tags and so on; '' once deleted.
    meta = Column(Text, nullable=False, default="")
    meta_version = Column(Integer, nullable=False, default=1)
    # Sync client id of the device behind the latest write to each part.
    meta_writer = Column(String, nullable=True)
    # 'v1z:...' (compressed, then encrypted) content; NULL until first saved and once deleted.
    # Deferred: lists and version checks shouldn't load megabytes they don't use.
    body = deferred(Column(Text, nullable=True))
    body_version = Column(Integer, nullable=False, default=0, server_default="0")
    body_writer = Column(String, nullable=True)
    # When the content last changed, by the clock of the device that changed it.
    edited_at = Column(DateTime(timezone=True), nullable=True)
    deleted = Column(Boolean, nullable=False, default=False, server_default="false")
    seq = Column(BigInteger, nullable=False)
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    __table_args__ = (Index("ix_pages_user_seq", "user_id", "seq"),)
