import os
import shutil
import uuid
from datetime import date
from typing import List

from fastapi import Depends, FastAPI, File, HTTPException, Query, UploadFile, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from sqlalchemy.orm import Session

import crud
import models
import schemas
from database import engine, get_db, run_schema_migrations
from security import (
    create_access_token,
    get_current_user,
    hash_password,
    normalize_mobile_number,
    send_signup_otp,
    verify_password,
    verify_signup_otp,
)

models.Base.metadata.create_all(bind=engine)
run_schema_migrations()

app = FastAPI(title="Vault API")

frontend_url = os.environ.get("FRONTEND_URL", "http://localhost:5173")
origins = [url.strip() for url in frontend_url.split(",")] if frontend_url else ["*"]

app.add_middleware(
    CORSMiddleware,
    allow_origins=origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

UPLOAD_DIR = "uploads"
if not os.path.exists(UPLOAD_DIR):
    os.makedirs(UPLOAD_DIR)


@app.get("/")
async def root():
    return {"message": "Welcome to Vault API"}


@app.get("/health")
async def health_check():
    return {"status": "healthy"}


@app.post("/api/auth/send-signup-otp")
def send_signup_otp_endpoint(payload: schemas.SendOtpRequest, db: Session = Depends(get_db)):
    try:
        mobile_number = normalize_mobile_number(payload.mobile_number)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    existing_user = db.query(models.User).filter(models.User.mobile_number == mobile_number).first()
    if existing_user is not None:
        raise HTTPException(status_code=409, detail="Mobile number is already registered.")

    try:
        session_id = send_signup_otp(mobile_number)
    except RuntimeError as exc:
        detail = str(exc)
        error_status = 503 if "configured" in detail.lower() else 502
        raise HTTPException(status_code=error_status, detail=detail) from exc

    otp_session = (
        db.query(models.OtpSession)
        .filter(
            models.OtpSession.mobile_number == mobile_number,
            models.OtpSession.purpose == "signup",
        )
        .first()
    )
    if otp_session is None:
        otp_session = models.OtpSession(
            mobile_number=mobile_number,
            session_id=session_id,
            purpose="signup",
        )
        db.add(otp_session)
    else:
        otp_session.session_id = session_id

    db.commit()
    return {"message": "OTP sent successfully."}


@app.post("/api/auth/verify-signup-otp", response_model=schemas.AuthTokenResponse)
def verify_signup_otp_endpoint(
    payload: schemas.VerifySignupOtpRequest,
    db: Session = Depends(get_db),
):
    try:
        mobile_number = normalize_mobile_number(payload.mobile_number)
        password_hash = hash_password(payload.password)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    existing_user = db.query(models.User).filter(models.User.mobile_number == mobile_number).first()
    if existing_user is not None:
        raise HTTPException(status_code=409, detail="Mobile number is already registered.")

    otp_session = (
        db.query(models.OtpSession)
        .filter(
            models.OtpSession.mobile_number == mobile_number,
            models.OtpSession.purpose == "signup",
        )
        .first()
    )
    if otp_session is None:
        raise HTTPException(status_code=400, detail="Please request an OTP first.")

    try:
        is_valid_otp = verify_signup_otp(otp_session.session_id, payload.otp)
    except RuntimeError as exc:
        detail = str(exc)
        error_status = 503 if "configured" in detail.lower() else 502
        raise HTTPException(status_code=error_status, detail=detail) from exc

    if not is_valid_otp:
        raise HTTPException(status_code=400, detail="Invalid or expired OTP.")

    user = models.User(
        mobile_number=mobile_number,
        password_hash=password_hash,
        is_mobile_verified=True,
    )
    db.add(user)
    db.flush()

    db.delete(otp_session)
    db.commit()
    db.refresh(user)

    access_token = create_access_token({"sub": user.id, "mobile_number": user.mobile_number})
    return {"access_token": access_token, "token_type": "bearer", "user": user}


@app.post("/api/auth/login", response_model=schemas.AuthTokenResponse)
def login(payload: schemas.UserLogin, db: Session = Depends(get_db)):
    try:
        mobile_number = normalize_mobile_number(payload.mobile_number)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    user = db.query(models.User).filter(models.User.mobile_number == mobile_number).first()
    if user is None or not verify_password(payload.password, user.password_hash):
        raise HTTPException(status_code=401, detail="Invalid mobile number or password.")

    if not user.is_mobile_verified:
        raise HTTPException(status_code=403, detail="Mobile number is not verified.")

    access_token = create_access_token({"sub": user.id, "mobile_number": user.mobile_number})
    return {"access_token": access_token, "token_type": "bearer", "user": user}


@app.get("/api/auth/me", response_model=schemas.CurrentUserResponse)
def get_me(current_user: models.User = Depends(get_current_user)):
    return current_user


@app.delete("/api/auth/me")
def delete_my_account(
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
):
    success = crud.delete_user(db, current_user.id)
    if not success:
        raise HTTPException(status_code=404, detail="User not found.")
    return {"message": "Account deleted successfully."}


@app.post("/api/auth/set-vault-flag")
def set_vault_flag(
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
):
    current_user.has_set_vault = True
    db.commit()
    return {"message": "Vault flag set."}


@app.post("/api/auth/master-seed")
def store_master_seed(
    payload: schemas.UpdateMasterSeed,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
):
    current_user.encrypted_master_seed = payload.encrypted_master_seed
    # Always replaced along with the seed: a stale verifier would reject the right phrase.
    current_user.seed_verifier = payload.seed_verifier
    if not current_user.has_set_vault:
        current_user.has_set_vault = True
    db.commit()
    return {"message": "Master seed stored."}


@app.post("/api/auth/send-reset-otp", status_code=status.HTTP_501_NOT_IMPLEMENTED)
def send_reset_otp():
    raise HTTPException(status_code=501, detail="Password reset OTP is not implemented yet.")


@app.post("/api/auth/reset-password", status_code=status.HTTP_501_NOT_IMPLEMENTED)
def reset_password():
    raise HTTPException(status_code=501, detail="Password reset is not implemented yet.")


@app.post("/api/upload")
async def upload_image(
    file: UploadFile = File(...),
    note_id: str = "misc",
    filename: str | None = None,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
):
    safe_note_id = os.path.basename(note_id.strip() or "misc")
    existing_note = db.query(models.Note).filter(models.Note.id == safe_note_id).first()
    if existing_note is not None and existing_note.user_id != current_user.id:
        raise HTTPException(status_code=403, detail="You cannot upload files to this note.")

    note_folder = os.path.join(UPLOAD_DIR, current_user.id, safe_note_id)
    os.makedirs(note_folder, exist_ok=True)

    if filename is not None:
        # Chosen by the client so an image added offline already has its final URL. Uploading the
        # same name again (a retried sync) is a no-op.
        if not crud.is_client_upload_name(filename):
            raise HTTPException(status_code=400, detail="Invalid file name.")
        unique_filename = filename
        file_path = os.path.join(note_folder, unique_filename)
        if os.path.exists(file_path):
            return {"url": f"/api/uploads/{safe_note_id}/{unique_filename}"}
    else:
        file_extension = os.path.splitext(file.filename or "")[1]
        unique_filename = f"{uuid.uuid4()}{file_extension}"
        file_path = os.path.join(note_folder, unique_filename)

    with open(file_path, "wb") as buffer:
        shutil.copyfileobj(file.file, buffer)

    return {"url": f"/api/uploads/{safe_note_id}/{unique_filename}"}


@app.get("/api/uploads/{note_id}/{filename}")
def get_uploaded_file(
    note_id: str,
    filename: str,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
):
    safe_note_id = os.path.basename(note_id)
    safe_filename = os.path.basename(filename)
    if safe_note_id != note_id or safe_filename != filename:
        raise HTTPException(status_code=400, detail="Invalid file path.")

    user_scoped_path = os.path.join(UPLOAD_DIR, current_user.id, safe_note_id, safe_filename)
    if os.path.exists(user_scoped_path):
        media_type = "application/octet-stream" if safe_filename.endswith(".enc") else None
        return FileResponse(user_scoped_path, media_type=media_type)

    note = db.query(models.Note).filter(models.Note.id == safe_note_id).first()
    if note is None or note.user_id != current_user.id:
        raise HTTPException(status_code=404, detail="File not found.")

    legacy_path = os.path.join(UPLOAD_DIR, safe_note_id, safe_filename)
    if os.path.exists(legacy_path):
        media_type = "application/octet-stream" if safe_filename.endswith(".enc") else None
        return FileResponse(legacy_path, media_type=media_type)

    raise HTTPException(status_code=404, detail="File not found.")


@app.delete("/api/uploads/{note_id}/{filename}")
def delete_uploaded_file(
    note_id: str,
    filename: str,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
):
    safe_note_id = os.path.basename(note_id)
    safe_filename = os.path.basename(filename)
    if safe_note_id != note_id or safe_filename != filename or {note_id, filename} & {".", ".."}:
        raise HTTPException(status_code=400, detail="Invalid file path.")
    if not crud.delete_upload(db, current_user.id, safe_note_id, safe_filename):
        raise HTTPException(status_code=404, detail="File not found.")
    return {"message": "File deleted."}


@app.post("/notes/", response_model=schemas.NoteResponse)
def create_note(
    note: schemas.NoteCreate,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
):
    try:
        return crud.create_note(db=db, user_id=current_user.id, note=note)
    except crud.InvalidParentError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.get("/notes/", response_model=List[schemas.NoteResponse])
def read_notes(
    skip: int = 0,
    limit: int = 100,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
):
    return crud.get_notes(db, user_id=current_user.id, skip=skip, limit=limit)


@app.get("/notes/{note_id}", response_model=schemas.NoteResponse)
def read_note(
    note_id: str,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
):
    db_note = crud.get_note(db, user_id=current_user.id, note_id=note_id)
    if db_note is None:
        raise HTTPException(status_code=404, detail="Note not found")
    return db_note


@app.put("/notes/{note_id}", response_model=schemas.NoteResponse)
def update_note(
    note_id: str,
    note: schemas.NoteUpdate,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
):
    db_note = crud.update_note(db, user_id=current_user.id, note_id=note_id, note=note)
    if db_note is None:
        raise HTTPException(status_code=404, detail="Note not found")
    return db_note


@app.delete("/notes/{note_id}")
def delete_note(
    note_id: str,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
):
    success = crud.delete_note(db, user_id=current_user.id, note_id=note_id)
    if not success:
        raise HTTPException(status_code=404, detail="Note not found")
    return {"message": "Note deleted successfully"}


@app.put("/api/notes/{note_id}/schedule", response_model=schemas.NoteResponse)
def update_note_schedule(
    note_id: str,
    data: schemas.NoteScheduleUpdate,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
):
    db_note = crud.update_note_schedule(db, user_id=current_user.id, note_id=note_id, data=data)
    if db_note is None:
        raise HTTPException(status_code=404, detail="Note not found")
    return db_note


@app.put("/api/notes/{note_id}/parent", response_model=schemas.NoteResponse)
def update_note_parent(
    note_id: str,
    data: schemas.NoteParentUpdate,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
):
    if not data.clear_parent and not data.parent_note_id:
        raise HTTPException(status_code=400, detail="Provide parent_note_id or clear_parent")
    parent_note_id = None if data.clear_parent else data.parent_note_id
    try:
        db_note = crud.set_note_parent(db, user_id=current_user.id, note_id=note_id, parent_note_id=parent_note_id)
    except crud.InvalidParentError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    if db_note is None:
        raise HTTPException(status_code=404, detail="Note not found")
    return db_note


@app.post("/api/canvases/", response_model=schemas.CanvasListResponse)
def create_canvas(
    canvas: schemas.CanvasCreate,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
):
    return crud.create_canvas(db=db, user_id=current_user.id, canvas=canvas)


@app.get("/api/canvases/", response_model=List[schemas.CanvasListResponse])
def list_canvases(
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
):
    return crud.get_canvases(db, user_id=current_user.id)


@app.get("/api/canvases/{canvas_id}", response_model=schemas.CanvasResponse)
def get_canvas(
    canvas_id: str,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
):
    db_canvas = crud.get_canvas(db, user_id=current_user.id, canvas_id=canvas_id)
    if db_canvas is None:
        raise HTTPException(status_code=404, detail="Canvas not found")
    return db_canvas


@app.put("/api/canvases/{canvas_id}", response_model=schemas.CanvasListResponse)
def update_canvas(
    canvas_id: str,
    canvas: schemas.CanvasUpdate,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
):
    db_canvas = crud.update_canvas(db, user_id=current_user.id, canvas_id=canvas_id, canvas=canvas)
    if db_canvas is None:
        raise HTTPException(status_code=404, detail="Canvas not found")
    return db_canvas


@app.delete("/api/canvases/{canvas_id}")
def delete_canvas(
    canvas_id: str,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
):
    success = crud.delete_canvas(db, user_id=current_user.id, canvas_id=canvas_id)
    if not success:
        raise HTTPException(status_code=404, detail="Canvas not found")
    return {"message": "Canvas deleted successfully"}


@app.post("/api/canvases/{canvas_id}/nodes/", response_model=schemas.CanvasNodeResponse)
def create_canvas_node(
    canvas_id: str,
    data: schemas.CanvasNodeCreate,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
):
    if crud.get_canvas(db, current_user.id, canvas_id) is None:
        raise HTTPException(status_code=404, detail="Canvas not found")

    db_node = crud.create_canvas_node(db, user_id=current_user.id, canvas_id=canvas_id, data=data)
    if db_node is None:
        raise HTTPException(status_code=404, detail="Note or parent node not found")
    return db_node


@app.put("/api/canvases/{canvas_id}/nodes/{node_id}", response_model=schemas.CanvasNodeResponse)
def update_canvas_node(
    canvas_id: str,
    node_id: str,
    data: schemas.CanvasNodeUpdate,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
):
    db_node = crud.update_canvas_node(db, user_id=current_user.id, node_id=node_id, data=data)
    if db_node is None:
        raise HTTPException(status_code=404, detail="Canvas node not found")
    return db_node


@app.delete("/api/canvases/{canvas_id}/nodes/{node_id}")
def delete_canvas_node(
    canvas_id: str,
    node_id: str,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
):
    success = crud.delete_canvas_node(db, user_id=current_user.id, node_id=node_id)
    if not success:
        raise HTTPException(status_code=404, detail="Canvas node not found")
    return {"message": "Node removed from canvas"}


@app.post("/api/canvases/{canvas_id}/nodes/{node_id}/branch", response_model=schemas.CanvasNodeResponse)
def create_branch(
    canvas_id: str,
    node_id: str,
    data: schemas.BranchCreate,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
):
    db_node = crud.create_branch(
        db,
        user_id=current_user.id,
        canvas_id=canvas_id,
        parent_node_id=node_id,
        data=data,
    )
    if db_node is None:
        raise HTTPException(status_code=404, detail="Parent node not found")
    return db_node


@app.get("/api/timeline/")
def get_timeline(
    start_date: date = Query(...),
    end_date: date = Query(...),
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
):
    return crud.get_timeline(db, current_user.id, start_date, end_date)


@app.get("/api/timestream/")
def get_timestream_view(
    start_date: date,
    end_date: date,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
):
    return crud.get_timestream(db, current_user.id, start_date, end_date)


@app.put("/api/notes/{note_id}/recurrence", response_model=schemas.NoteResponse)
def update_recurrence(
    note_id: str,
    data: schemas.RecurrenceUpdate,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
):
    db_note = crud.update_recurrence(db, user_id=current_user.id, note_id=note_id, data=data)
    if db_note is None:
        raise HTTPException(status_code=404, detail="Note not found")
    return db_note


@app.put("/api/occurrences/{occurrence_id}/status", response_model=schemas.OccurrenceResponse)
def update_occurrence_status(
    occurrence_id: str,
    data: schemas.OccurrenceStatusUpdate,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
):
    occ = crud.update_occurrence_status(db, user_id=current_user.id, occurrence_id=occurrence_id, data=data)
    if occ is None:
        raise HTTPException(status_code=404, detail="Occurrence not found")
    return occ


@app.put("/api/notes/{note_id}/occurrences/{occurrence_date}", response_model=schemas.OccurrenceResponse)
def set_occurrence_by_date(
    note_id: str,
    occurrence_date: date,
    data: schemas.OccurrenceDateUpdate,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
):
    occ = crud.set_occurrence_by_date(db, current_user.id, note_id, occurrence_date, data)
    if occ is None:
        raise HTTPException(status_code=404, detail="Note not found")
    return occ


@app.post("/api/sync/push", response_model=schemas.SyncPushResponse)
def push_sync_ops(
    payload: schemas.SyncPushRequest,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
):
    if len(payload.ops) > 200:
        raise HTTPException(status_code=413, detail="Send at most 200 operations per push.")
    return {"results": crud.apply_sync_ops(db, current_user.id, payload.client_id, payload.ops)}


@app.get("/api/sync/snapshot", response_model=schemas.SnapshotResponse)
def get_sync_snapshot(
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
):
    return crud.get_snapshot(db, current_user.id)


@app.get("/api/hisab/changes", response_model=schemas.HisabChangesResponse)
def get_hisab_changes(
    since: int = Query(0, ge=0),
    limit: int = Query(1000, ge=1, le=1000),
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
):
    return crud.get_hisab_changes(db, current_user.id, since, limit)


@app.post("/api/feedback/", response_model=schemas.FeedbackResponse)
def create_feedback(
    feedback: schemas.FeedbackCreate,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
):
    return crud.create_feedback(db=db, user_id=current_user.id, feedback=feedback)


@app.get("/api/pages/changes", response_model=schemas.PageChangesResponse)
def get_page_changes(
    since: int = Query(0, ge=0),
    limit: int = Query(500, ge=1, le=500),
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
):
    return crud.get_page_changes(db, current_user.id, since, limit)


@app.get("/api/pages/{page_id}/body", response_model=schemas.PageBodyResponse)
def get_page_body(
    page_id: str,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
):
    body = crud.get_page_body(db, current_user.id, page_id)
    if body is None:
        raise HTTPException(status_code=404, detail="Page not found.")
    return body
