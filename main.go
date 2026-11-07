package main

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"embed"
	"encoding/hex"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"golang.org/x/crypto/bcrypt"
	_ "modernc.org/sqlite"
)

//go:embed web/*
var webFiles embed.FS

const (
	defaultAddr = "127.0.0.1:4001"
	maxUpload   = int64(2 << 30)
	chunkSize   = int64(4 << 20)
	pageSize    = 20
	sessionTTL  = 7 * 24 * time.Hour
)

type server struct {
	db               *sql.DB
	data, files, tmp string
}
type ctxKey string

const userKey ctxKey = "user"

type jsonError struct {
	Error string `json:"error"`
}
type fileInfo struct {
	ID        int64  `json:"id"`
	Name      string `json:"name"`
	Size      int64  `json:"size"`
	Time      string `json:"time"`
	CreatedAt int64  `json:"created_at"`
	MimeType  string `json:"mime_type"`
}

func main() {
	addrFlag := flag.String("addr", "", "监听地址，覆盖 E5DTREEPAN_ADDR（默认 "+defaultAddr+"）")
	flag.Parse()
	data := getenv("E5DTREEPAN_DATA_DIR", "./data")
	addr := resolveAddr(*addrFlag)
	if err := os.MkdirAll(filepath.Join(data, "files"), 0700); err != nil {
		log.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Join(data, "tmp"), 0700); err != nil {
		log.Fatal(err)
	}
	db, err := sql.Open("sqlite", filepath.Join(data, "app.db"))
	if err != nil {
		log.Fatal(err)
	}
	defer db.Close()
	s := &server{db: db, data: data, files: filepath.Join(data, "files"), tmp: filepath.Join(data, "tmp")}
	if err := s.initDB(); err != nil {
		log.Fatal(err)
	}
	mux := http.NewServeMux()
	mux.HandleFunc("/api/", s.api)
	mux.HandleFunc("/", s.static)
	log.Printf("e5dtreePan listening on %s", addr)
	server := &http.Server{Addr: addr, Handler: logging(mux), ReadHeaderTimeout: 10 * time.Second, IdleTimeout: 120 * time.Second}
	log.Fatal(server.ListenAndServe())
}

// resolveAddr 按 -addr > E5DTREEPAN_ADDR > 默认值 的顺序确定监听地址。
func resolveAddr(flagAddr string) string {
	if v := strings.TrimSpace(flagAddr); v != "" {
		return v
	}
	return getenv("E5DTREEPAN_ADDR", defaultAddr)
}

func getenv(k, fallback string) string {
	if v := os.Getenv(k); v != "" {
		return v
	}
	return fallback
}

func (s *server) initDB() error {
	if _, err := s.db.Exec(`PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL;`); err != nil {
		return err
	}
	_, err := s.db.Exec(`CREATE TABLE IF NOT EXISTS users (id INTEGER PRIMARY KEY, username TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);
CREATE TABLE IF NOT EXISTS clipboard (id INTEGER PRIMARY KEY CHECK(id=1), content TEXT NOT NULL DEFAULT '', updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS files (id INTEGER PRIMARY KEY AUTOINCREMENT, uuid TEXT NOT NULL UNIQUE, name TEXT NOT NULL, size INTEGER NOT NULL, sha256 TEXT NOT NULL DEFAULT '', mime_type TEXT NOT NULL DEFAULT 'application/octet-stream', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS uploads (upload_id TEXT PRIMARY KEY, name TEXT NOT NULL, size INTEGER NOT NULL, chunk_size INTEGER NOT NULL, total_chunks INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'uploading', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);`)
	if err != nil {
		return err
	}
	var count int
	if err = s.db.QueryRow("SELECT COUNT(*) FROM users").Scan(&count); err != nil {
		return err
	}
	if count == 0 {
		hash, e := bcrypt.GenerateFromPassword([]byte("admin"), bcrypt.DefaultCost)
		if e != nil {
			return e
		}
		now := time.Now().Unix()
		if _, e = s.db.Exec("INSERT INTO users(id,username,password_hash,created_at,updated_at) VALUES(1,'admin',?,?,?)", string(hash), now, now); e != nil {
			return e
		}
	}
	now := time.Now().Unix()
	_, _ = s.db.Exec("DELETE FROM sessions WHERE expires_at < ?", now)
	return s.cleanupUploads(now - int64((24*time.Hour)/time.Second))
}

func (s *server) cleanupUploads(before int64) error {
	rows, err := s.db.Query("SELECT upload_id FROM uploads WHERE status='uploading' AND updated_at < ?", before)
	if err != nil {
		return err
	}
	var ids []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			rows.Close()
			return err
		}
		ids = append(ids, id)
	}
	if err := rows.Close(); err != nil {
		return err
	}
	for _, id := range ids {
		_, _ = s.db.Exec("DELETE FROM uploads WHERE upload_id=?", id)
		_ = os.RemoveAll(filepath.Join(s.tmp, id))
	}
	return nil
}

func (s *server) static(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		http.Error(w, "method not allowed", 405)
		return
	}
	name := strings.TrimPrefix(r.URL.Path, "/")
	if name == "" || name == "index.html" {
		name = "web/index.html"
	} else if !strings.HasPrefix(name, "web/") {
		name = "web/" + name
	}
	b, err := webFiles.ReadFile(name)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("Content-Type", contentType(name))
	w.WriteHeader(http.StatusOK)
	if r.Method == http.MethodGet {
		_, _ = w.Write(b)
	}
}
func contentType(name string) string {
	switch filepath.Ext(name) {
	case ".html":
		return "text/html; charset=utf-8"
	case ".css":
		return "text/css; charset=utf-8"
	case ".js":
		return "application/javascript; charset=utf-8"
	case ".png":
		return "image/png"
	case ".woff2":
		return "font/woff2"
	case ".txt":
		return "text/plain; charset=utf-8"
	}
	return "application/octet-stream"
}
func logging(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { next.ServeHTTP(w, r) })
}

func (s *server) api(w http.ResponseWriter, r *http.Request) {
	if r.URL.Path == "/api/login" {
		if r.Method == http.MethodPost {
			s.login(w, r)
		} else {
			method(w, http.MethodPost)
		}
		return
	}
	if r.URL.Path == "/api/logout" {
		if r.Method == http.MethodPost {
			s.logout(w, r)
		} else {
			method(w, http.MethodPost)
		}
		return
	}
	user, ok := s.auth(r)
	if !ok {
		writeError(w, http.StatusUnauthorized, "未登录或登录已过期")
		return
	}
	r = r.WithContext(context.WithValue(r.Context(), userKey, user))
	switch {
	case r.URL.Path == "/api/me":
		s.me(w, r)
	case r.URL.Path == "/api/clipboard":
		s.clipboard(w, r)
	case r.URL.Path == "/api/user":
		s.user(w, r)
	case r.URL.Path == "/api/user/password":
		s.password(w, r)
	case r.URL.Path == "/api/files":
		s.listFiles(w, r)
	case r.URL.Path == "/api/files/upload/init":
		s.uploadInit(w, r)
	case r.URL.Path == "/api/files/upload/chunk":
		s.uploadChunk(w, r)
	case r.URL.Path == "/api/files/upload/complete":
		s.uploadComplete(w, r)
	case strings.HasPrefix(r.URL.Path, "/api/files/upload/"):
		s.cancelUpload(w, r)
	case strings.HasPrefix(r.URL.Path, "/api/files/"):
		s.fileAction(w, r)
	default:
		http.NotFound(w, r)
	}
}
func method(w http.ResponseWriter, want string) {
	w.Header().Set("Allow", want)
	writeError(w, 405, "请求方法不支持")
}
func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}
func writeError(w http.ResponseWriter, status int, msg string) { writeJSON(w, status, jsonError{msg}) }
func decode(r *http.Request, v any) error {
	d := json.NewDecoder(io.LimitReader(r.Body, 2<<20))
	d.DisallowUnknownFields()
	return d.Decode(v)
}

func (s *server) login(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Username string `json:"username"`
		Password string `json:"password"`
	}
	if decode(r, &in) != nil {
		writeError(w, 400, "请求数据无效")
		return
	}
	var id int64
	var username, hash string
	err := s.db.QueryRow("SELECT id,username,password_hash FROM users WHERE username=?", strings.TrimSpace(in.Username)).Scan(&id, &username, &hash)
	if err != nil || bcrypt.CompareHashAndPassword([]byte(hash), []byte(in.Password)) != nil {
		writeError(w, 401, "用户名或密码错误")
		return
	}
	token, _ := randomID(32)
	sum := sha256.Sum256([]byte(token))
	now := time.Now()
	_, err = s.db.Exec("INSERT INTO sessions(token_hash,user_id,created_at,expires_at) VALUES(?,?,?,?)", hex.EncodeToString(sum[:]), id, now.Unix(), now.Add(sessionTTL).Unix())
	if err != nil {
		writeError(w, 500, "登录失败")
		return
	}
	secure := r.Header.Get("X-Forwarded-Proto") == "https" || os.Getenv("E5DTREEPAN_COOKIE_SECURE") == "1"
	http.SetCookie(w, &http.Cookie{Name: "e5dtreepan_session", Value: token, Path: "/", HttpOnly: true, Secure: secure, SameSite: http.SameSiteLaxMode, MaxAge: int(sessionTTL / time.Second)})
	writeJSON(w, 200, map[string]any{"username": username})
}
func (s *server) logout(w http.ResponseWriter, r *http.Request) {
	if c, err := r.Cookie("e5dtreepan_session"); err == nil {
		sum := sha256.Sum256([]byte(c.Value))
		_, _ = s.db.Exec("DELETE FROM sessions WHERE token_hash=?", hex.EncodeToString(sum[:]))
	}
	http.SetCookie(w, &http.Cookie{Name: "e5dtreepan_session", Value: "", Path: "/", MaxAge: -1, HttpOnly: true})
	writeJSON(w, 200, map[string]any{"ok": true})
}
func (s *server) auth(r *http.Request) (int64, bool) {
	c, err := r.Cookie("e5dtreepan_session")
	if err != nil {
		return 0, false
	}
	sum := sha256.Sum256([]byte(c.Value))
	var id int64
	err = s.db.QueryRow("SELECT user_id FROM sessions WHERE token_hash=? AND expires_at>?", hex.EncodeToString(sum[:]), time.Now().Unix()).Scan(&id)
	return id, err == nil
}
func (s *server) me(w http.ResponseWriter, r *http.Request) {
	var name string
	if err := s.db.QueryRow("SELECT username FROM users WHERE id=?", r.Context().Value(userKey)).Scan(&name); err != nil {
		writeError(w, 500, "读取用户失败")
		return
	}
	writeJSON(w, 200, map[string]string{"username": name})
}

func (s *server) clipboard(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodGet:
		var content string
		var updated int64
		if err := s.db.QueryRow("SELECT content,updated_at FROM clipboard WHERE id=1").Scan(&content, &updated); err != nil && !errors.Is(err, sql.ErrNoRows) {
			writeError(w, 500, "读取剪贴板失败")
			return
		}
		writeJSON(w, 200, map[string]any{"content": content, "updated_at": updated})
	case http.MethodPut:
		var in struct {
			Content string `json:"content"`
		}
		if decode(r, &in) != nil {
			writeError(w, 400, "请求数据无效")
			return
		}
		if len([]byte(in.Content)) > 1<<20 {
			writeError(w, 413, "剪贴板内容不能超过 1 MB")
			return
		}
		now := time.Now().Unix()
		_, err := s.db.Exec("INSERT INTO clipboard(id,content,updated_at) VALUES(1,?,?) ON CONFLICT(id) DO UPDATE SET content=excluded.content,updated_at=excluded.updated_at", in.Content, now)
		if err != nil {
			writeError(w, 500, "保存剪贴板失败")
			return
		}
		writeJSON(w, 200, map[string]any{"content": in.Content, "updated_at": now})
	case http.MethodDelete:
		now := time.Now().Unix()
		_, err := s.db.Exec("INSERT INTO clipboard(id,content,updated_at) VALUES(1,'',?) ON CONFLICT(id) DO UPDATE SET content='',updated_at=excluded.updated_at", now)
		if err != nil {
			writeError(w, 500, "清空剪贴板失败")
			return
		}
		writeJSON(w, 200, map[string]any{"ok": true})
	default:
		method(w, http.MethodGet+", "+http.MethodPut+", "+http.MethodDelete)
	}
}

func (s *server) listFiles(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		method(w, http.MethodGet)
		return
	}
	page, _ := strconv.Atoi(r.URL.Query().Get("page"))
	if page < 1 {
		page = 1
	}
	var total int
	if err := s.db.QueryRow("SELECT COUNT(*) FROM files").Scan(&total); err != nil {
		writeError(w, 500, "读取文件列表失败")
		return
	}
	rows, err := s.db.Query("SELECT id,name,size,mime_type,created_at FROM files ORDER BY created_at DESC,id DESC LIMIT ? OFFSET ?", pageSize, (page-1)*pageSize)
	if err != nil {
		writeError(w, 500, "读取文件列表失败")
		return
	}
	defer rows.Close()
	items := []fileInfo{}
	for rows.Next() {
		var f fileInfo
		if err = rows.Scan(&f.ID, &f.Name, &f.Size, &f.MimeType, &f.CreatedAt); err != nil {
			writeError(w, 500, "读取文件列表失败")
			return
		}
		f.Time = time.Unix(f.CreatedAt, 0).Format("2006-01-02 15:04")
		items = append(items, f)
	}
	free := diskFree(s.data)
	diskTotalBytes := diskTotal(s.data)
	pages := (total + pageSize - 1) / pageSize
	if pages < 1 {
		pages = 1
	}
	writeJSON(w, 200, map[string]any{"total": total, "page": page, "page_size": pageSize, "total_pages": pages, "items": items, "free_bytes": free, "total_bytes": diskTotalBytes})
}
func diskFree(path string) int64 { return diskFreeImpl(path) }
func diskTotal(path string) int64 { return diskTotalImpl(path) }

func (s *server) uploadInit(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		method(w, http.MethodPost)
		return
	}
	var in struct {
		Name        string `json:"name"`
		Size        int64  `json:"size"`
		TotalChunks int    `json:"total_chunks"`
		ChunkSize   int64  `json:"chunk_size"`
		UploadID    string `json:"upload_id"`
	}
	if decode(r, &in) != nil {
		writeError(w, 400, "请求数据无效")
		return
	}
	in.Name = strings.TrimSpace(in.Name)
	if in.Name == "" || len([]byte(in.Name)) > 512 || strings.ContainsAny(in.Name, "/\\\x00") {
		writeError(w, 400, "文件名无效")
		return
	}
	if in.Size < 0 || in.Size > maxUpload {
		writeError(w, 413, "文件超过 2 GB 限制")
		return
	}
	if in.ChunkSize <= 0 || in.ChunkSize > chunkSize {
		in.ChunkSize = chunkSize
	}
	if in.TotalChunks <= 0 {
		in.TotalChunks = int((in.Size + in.ChunkSize - 1) / in.ChunkSize)
		if in.Size == 0 {
			in.TotalChunks = 1
		}
	}
	id := in.UploadID
	if id == "" {
		id, _ = randomID(16)
	} else if !validID(id) {
		writeError(w, 400, "上传任务无效")
		return
	}
	expectedChunks := int((in.Size + in.ChunkSize - 1) / in.ChunkSize)
	if in.Size == 0 {
		expectedChunks = 1
	}
	if in.TotalChunks > 0 && in.TotalChunks != expectedChunks {
		writeError(w, 400, "分片数量与文件大小不匹配")
		return
	}
	in.TotalChunks = expectedChunks
	var oldName string
	var oldSize, oldChunk int64
	var oldTotal int
	err := s.db.QueryRow("SELECT name,size,chunk_size,total_chunks FROM uploads WHERE upload_id=? AND status='uploading'", id).Scan(&oldName, &oldSize, &oldChunk, &oldTotal)
	if err == nil {
		if oldName != in.Name || oldSize != in.Size {
			writeError(w, 409, "上传任务信息不一致")
			return
		}
		in.ChunkSize = oldChunk
		in.TotalChunks = oldTotal
	} else {
		if in.UploadID != "" {
			id, _ = randomID(16)
		}
		now := time.Now().Unix()
		_, err = s.db.Exec("INSERT INTO uploads(upload_id,name,size,chunk_size,total_chunks,status,created_at,updated_at) VALUES(?,?,?,?,?,'uploading',?,?)", id, in.Name, in.Size, in.ChunkSize, in.TotalChunks, now, now)
		if err != nil {
			writeError(w, 500, "创建上传任务失败")
			return
		}
		if err = os.MkdirAll(filepath.Join(s.tmp, id), 0700); err != nil {
			writeError(w, 500, "创建临时目录失败")
			return
		}
	}
	done := []int{}
	entries, _ := os.ReadDir(filepath.Join(s.tmp, id))
	for _, e := range entries {
		if n, er := strconv.Atoi(e.Name()); er == nil {
			done = append(done, n)
		}
	}
	writeJSON(w, 200, map[string]any{"upload_id": id, "chunk_size": in.ChunkSize, "total_chunks": in.TotalChunks, "uploaded_chunks": done})
}
func (s *server) uploadChunk(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		method(w, http.MethodPost)
		return
	}
	id := r.URL.Query().Get("upload_id")
	idx, err := strconv.Atoi(r.URL.Query().Get("chunk_index"))
	if err != nil || !validID(id) {
		writeError(w, 400, "上传参数无效")
		return
	}
	var size int64
	var total int
	var chunk int64
	var status string
	if err = s.db.QueryRow("SELECT size,total_chunks,chunk_size,status FROM uploads WHERE upload_id=?", id).Scan(&size, &total, &chunk, &status); err != nil || status != "uploading" || idx < 0 || idx >= total {
		writeError(w, 404, "上传任务不存在")
		return
	}
	expected := chunk
	if idx == total-1 {
		expected = size - int64(idx)*chunk
		if expected < 0 {
			writeError(w, 400, "分片参数无效")
			return
		}
	}
	if r.ContentLength >= 0 && r.ContentLength != expected {
		writeError(w, 400, "分片大小不正确")
		return
	}
	path := filepath.Join(s.tmp, id, strconv.Itoa(idx))
	if _, err = os.Stat(path); err == nil {
		writeJSON(w, 200, map[string]any{"ok": true, "duplicate": true})
		return
	}
	f, err := os.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
	if err != nil {
		writeError(w, 500, "创建分片失败")
		return
	}
	defer f.Close()
	n, err := io.Copy(f, http.MaxBytesReader(w, r.Body, expected+1))
	if err != nil || n != expected {
		_ = os.Remove(path)
		writeError(w, 400, "分片数据不完整")
		return
	}
	_, _ = s.db.Exec("UPDATE uploads SET updated_at=? WHERE upload_id=?", time.Now().Unix(), id)
	writeJSON(w, 200, map[string]any{"ok": true})
}
func (s *server) uploadComplete(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		method(w, http.MethodPost)
		return
	}
	var in struct {
		UploadID string `json:"upload_id"`
	}
	if decode(r, &in) != nil || !validID(in.UploadID) {
		writeError(w, 400, "上传参数无效")
		return
	}
	var name string
	var size int64
	var chunk int64
	var total int
	var status string
	if err := s.db.QueryRow("SELECT name,size,chunk_size,total_chunks,status FROM uploads WHERE upload_id=?", in.UploadID).Scan(&name, &size, &chunk, &total, &status); err != nil || status != "uploading" {
		writeError(w, 404, "上传任务不存在")
		return
	}
	tmp := filepath.Join(s.tmp, in.UploadID)
	for i := 0; i < total; i++ {
		if _, err := os.Stat(filepath.Join(tmp, strconv.Itoa(i))); err != nil {
			writeError(w, 409, "仍有分片未上传")
			return
		}
	}
	id, _ := randomID(16)
	tmpFile := filepath.Join(s.files, "."+id+".part")
	f, err := os.OpenFile(tmpFile, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
	if err != nil {
		writeError(w, 500, "创建文件失败")
		return
	}
	h := sha256.New()
	mw := io.MultiWriter(f, h)
	var copied int64
	for i := 0; i < total; i++ {
		part, e := os.Open(filepath.Join(tmp, strconv.Itoa(i)))
		if e != nil {
			f.Close()
			os.Remove(tmpFile)
			writeError(w, 500, "读取分片失败")
			return
		}
		n, e := io.Copy(mw, part)
		part.Close()
		copied += n
		if e != nil {
			f.Close()
			os.Remove(tmpFile)
			writeError(w, 500, "合并文件失败")
			return
		}
	}
	if copied != size {
		f.Close()
		os.Remove(tmpFile)
		writeError(w, 400, "合并后的文件大小不正确")
		return
	}
	if err = f.Close(); err != nil {
		os.Remove(tmpFile)
		writeError(w, 500, "写入文件失败")
		return
	}
	final := filepath.Join(s.files, id)
	if err = os.Rename(tmpFile, final); err != nil {
		os.Remove(tmpFile)
		writeError(w, 500, "保存文件失败")
		return
	}
	now := time.Now().Unix()
	mime := r.Header.Get("X-File-Mime")
	if mime == "" {
		mime = "application/octet-stream"
	}
	result, err := s.db.Exec("INSERT INTO files(uuid,name,size,sha256,mime_type,created_at,updated_at) VALUES(?,?,?,?,?,?,?)", id, name, size, hex.EncodeToString(h.Sum(nil)), mime, now, now)
	if err != nil {
		os.Remove(final)
		writeError(w, 500, "保存文件信息失败")
		return
	}
	fileID, _ := result.LastInsertId()
	_, _ = s.db.Exec("UPDATE uploads SET status='completed',updated_at=? WHERE upload_id=?", now, in.UploadID)
	_ = os.RemoveAll(tmp)
	writeJSON(w, 200, map[string]any{"id": fileID, "name": name, "size": size})
}
func (s *server) cancelUpload(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodDelete {
		method(w, http.MethodDelete)
		return
	}
	id := strings.TrimPrefix(r.URL.Path, "/api/files/upload/")
	if !validID(id) {
		writeError(w, 400, "上传任务无效")
		return
	}
	_, _ = s.db.Exec("DELETE FROM uploads WHERE upload_id=?", id)
	_ = os.RemoveAll(filepath.Join(s.tmp, id))
	writeJSON(w, 200, map[string]any{"ok": true})
}

func (s *server) fileAction(w http.ResponseWriter, r *http.Request) {
	rest := strings.TrimPrefix(r.URL.Path, "/api/files/")
	parts := strings.Split(strings.Trim(rest, "/"), "/")
	if len(parts) != 1 && !(len(parts) == 2 && parts[1] == "download") {
		http.NotFound(w, r)
		return
	}
	fid, err := strconv.ParseInt(parts[0], 10, 64)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	var uuid, name, mime string
	var size, created int64
	if err = s.db.QueryRow("SELECT uuid,name,size,mime_type,created_at FROM files WHERE id=?", fid).Scan(&uuid, &name, &size, &mime, &created); err != nil {
		http.NotFound(w, r)
		return
	}
	if len(parts) == 2 {
		if r.Method != http.MethodGet {
			method(w, http.MethodGet)
			return
		}
		f, err := os.Open(filepath.Join(s.files, uuid))
		if err != nil {
			http.NotFound(w, r)
			return
		}
		defer f.Close()
		safeName := strings.ReplaceAll(strings.ReplaceAll(name, "\"", "'"), "\r", "")
		safeName = strings.ReplaceAll(safeName, "\n", "")
		encoded := url.PathEscape(name)
		w.Header().Set("Content-Disposition", fmt.Sprintf("attachment; filename=\"%s\"; filename*=UTF-8''%s", safeName, encoded))
		w.Header().Set("Content-Type", "application/octet-stream")
		http.ServeContent(w, r, name, time.Unix(created, 0), f)
		return
	}
	if r.Method != http.MethodDelete {
		method(w, http.MethodDelete)
		return
	}
	if err := os.Remove(filepath.Join(s.files, uuid)); err != nil && !os.IsNotExist(err) {
		writeError(w, 500, "删除文件失败")
		return
	}
	if _, err = s.db.Exec("DELETE FROM files WHERE id=?", fid); err != nil {
		writeError(w, 500, "删除文件记录失败")
		return
	}
	writeJSON(w, 200, map[string]any{"ok": true})
}

func (s *server) user(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPut {
		method(w, http.MethodPut)
		return
	}
	var in struct {
		Username    string `json:"username"`
		NewPassword string `json:"new_password"`
	}
	if decode(r, &in) != nil {
		writeError(w, 400, "请求数据无效")
		return
	}
	name := strings.TrimSpace(in.Username)
	runeLen := len([]rune(name))
	if runeLen < 3 || runeLen > 32 {
		writeError(w, 400, "用户名长度须为 3 到 32 个字符")
		return
	}
	now := time.Now().Unix()
	// new_password 为空时只改用户名；带新密码则同时换密并在返回后强制重新登录
	if in.NewPassword == "" {
		if _, err := s.db.Exec("UPDATE users SET username=?,updated_at=? WHERE id=?", name, now, r.Context().Value(userKey)); err != nil {
			writeError(w, 409, "用户名已存在或更新失败")
			return
		}
		writeJSON(w, 200, map[string]any{"username": name, "password_changed": false})
		return
	}
	if len([]rune(in.NewPassword)) < 6 {
		writeError(w, 400, "新密码至少需要 6 个字符")
		return
	}
	next, err := bcrypt.GenerateFromPassword([]byte(in.NewPassword), bcrypt.DefaultCost)
	if err != nil {
		writeError(w, 500, "生成密码失败")
		return
	}
	if _, err = s.db.Exec("UPDATE users SET username=?,password_hash=?,updated_at=? WHERE id=?", name, string(next), now, r.Context().Value(userKey)); err != nil {
		writeError(w, 409, "用户名已存在或更新失败")
		return
	}
	if _, err = s.db.Exec("DELETE FROM sessions WHERE user_id=?", r.Context().Value(userKey)); err != nil {
		writeError(w, 500, "更新会话失败")
		return
	}
	http.SetCookie(w, &http.Cookie{Name: "e5dtreepan_session", Value: "", Path: "/", MaxAge: -1, HttpOnly: true})
	writeJSON(w, 200, map[string]any{"username": name, "password_changed": true})
}
func (s *server) password(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPut {
		method(w, http.MethodPut)
		return
	}
	var in struct {
		OldPassword string `json:"old_password"`
		NewPassword string `json:"new_password"`
	}
	if decode(r, &in) != nil {
		writeError(w, 400, "请求数据无效")
		return
	}
	var hash string
	if err := s.db.QueryRow("SELECT password_hash FROM users WHERE id=?", r.Context().Value(userKey)).Scan(&hash); err != nil || bcrypt.CompareHashAndPassword([]byte(hash), []byte(in.OldPassword)) != nil {
		writeError(w, 400, "当前密码不正确")
		return
	}
	if len([]rune(in.NewPassword)) < 6 {
		writeError(w, 400, "新密码至少需要 6 个字符")
		return
	}
	next, err := bcrypt.GenerateFromPassword([]byte(in.NewPassword), bcrypt.DefaultCost)
	if err != nil {
		writeError(w, 500, "生成密码失败")
		return
	}
	_, err = s.db.Exec("UPDATE users SET password_hash=?,updated_at=? WHERE id=?", string(next), time.Now().Unix(), r.Context().Value(userKey))
	if err != nil {
		writeError(w, 500, "更新密码失败")
		return
	}
	if _, err = s.db.Exec("DELETE FROM sessions WHERE user_id=?", r.Context().Value(userKey)); err != nil {
		writeError(w, 500, "更新会话失败")
		return
	}
	http.SetCookie(w, &http.Cookie{Name: "e5dtreepan_session", Value: "", Path: "/", MaxAge: -1, HttpOnly: true})
	writeJSON(w, 200, map[string]any{"ok": true})
}

func randomID(n int) (string, error) {
	b := make([]byte, n)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return hex.EncodeToString(b), nil
}
func validID(s string) bool {
	if len(s) < 8 || len(s) > 64 {
		return false
	}
	for _, c := range s {
		if !(c >= 'a' && c <= 'f' || c >= '0' && c <= '9') {
			return false
		}
	}
	return true
}
