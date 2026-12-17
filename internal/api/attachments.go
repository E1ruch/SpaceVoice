package api

import (
	"errors"
	"io"
	"mime"
	"net/http"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
)

const maxFileSize = 20 << 20

func readAttachment(w http.ResponseWriter, r *http.Request, input *appendCommand) bool {
	r.Body = http.MaxBytesReader(w, r.Body, maxFileSize+(32<<10))
	if err := r.ParseMultipartForm(256 << 10); err != nil {
		var limit *http.MaxBytesError
		if errors.As(err, &limit) {
			fail(w, 413, "file_too_large")
		} else {
			fail(w, 400, "invalid_file")
		}
		return false
	}
	form := r.MultipartForm
	defer form.RemoveAll()
	if len(form.File) != 1 || len(form.File["file"]) != 1 || len(form.Value["client_message_id"]) != 1 || len(form.Value["text"]) > 1 {
		fail(w, 400, "invalid_file")
		return false
	}
	header := form.File["file"][0]
	if header.Size > maxFileSize {
		fail(w, 413, "file_too_large")
		return false
	}
	name := header.Filename
	if !utf8.ValidString(name) || !validText(name, 255) || strings.IndexFunc(name, unicode.IsControl) >= 0 || strings.ContainsAny(name, "/\\") || name == "." || name == ".." {
		fail(w, 400, "invalid_file")
		return false
	}
	file, err := header.Open()
	if err != nil {
		fail(w, 500, "file_error")
		return false
	}
	defer file.Close()
	input.Data = make([]byte, header.Size)
	if _, err = io.ReadFull(file, input.Data); err != nil {
		fail(w, 500, "file_error")
		return false
	}
	if values := form.Value["reply_to"]; len(values) > 0 {
		input.ReplyTo = values[0]
	}
	input.Name = name
	input.ClientMessageID = form.Value["client_message_id"][0]
	if values := form.Value["text"]; len(values) > 0 {
		input.Text = strings.ReplaceAll(values[0], "\r\n", "\n")
	}
	return true
}

func (s *Server) downloadFile(w http.ResponseWriter, r *http.Request, current session) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var name string
	var data []byte
	err := s.db.QueryRow(r.Context(), `
 SELECT msg.file_name,msg.file_data FROM messages msg
 JOIN server_channels c ON c.id=msg.channel_id
 JOIN member_access m ON m.space_id=c.space_id
 WHERE msg.id=$1 AND msg.file_name IS NOT NULL AND c.kind='text' AND m.user_id=$2 AND `+channelAccess, id, current.User.ID).Scan(&name, &data)
	if errors.Is(err, pgx.ErrNoRows) {
		fail(w, 404, "file_not_found")
		return
	}
	if err != nil {
		s.databaseError(w, r, err)
		return
	}
	w.Header().Set("Cache-Control", "private, no-store")
	w.Header().Set("Content-Type", "application/octet-stream")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Content-Disposition", mime.FormatMediaType("attachment", map[string]string{"filename": name}))
	w.Write(data)
}
