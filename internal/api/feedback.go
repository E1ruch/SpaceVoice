package api

import (
	"net/http"
	"strings"
)

func (s *Server) createFeedback(w http.ResponseWriter, r *http.Request, current session) {
	var input struct {
		Kind string `json:"kind"`
		Text string `json:"text"`
	}
	if !readJSON(w, r, &input) {
		return
	}
	input.Text = strings.TrimSpace(input.Text)
	if (input.Kind != "bug" && input.Kind != "suggestion") || !validText(input.Text, 2000) {
		fail(w, http.StatusBadRequest, "invalid_feedback")
		return
	}
	_, err := s.db.Exec(r.Context(), "INSERT INTO feedback (author_id,kind,body) VALUES ($1,$2,$3)", current.User.ID, input.Kind, input.Text)
	if err != nil {
		s.databaseError(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
