package api

import (
	"context"
	"sync"
	"time"
)

// A channel has at most one reader. Bound both queued IDs and concurrent
// pool acquisitions, leaving LISTEN free to process session revocations.
type deliveryQueue struct {
	ctx     context.Context
	hub     *eventHub
	load    func(context.Context, string, string) (message, error)
	slots   chan struct{}
	wg      sync.WaitGroup
	mu      sync.Mutex
	pending map[string][]string
	total   int
}

func newDeliveryQueue(ctx context.Context, h *eventHub, load func(context.Context, string, string) (message, error)) *deliveryQueue {
	return &deliveryQueue{ctx: ctx, hub: h, load: load, slots: make(chan struct{}, 4), pending: make(map[string][]string)}
}

func (h *eventHub) disconnectChannel(id string) {
	h.mu.Lock()
	defer h.mu.Unlock()
	for client := range h.byChannel[id] {
		h.detach(client)
		client.cancel()
	}
}

func (q *deliveryQueue) enqueue(id, msg string) {
	q.mu.Lock()
	defer q.mu.Unlock()
	queue := q.pending[id]
	if len(queue) >= 64 || q.total >= 512 {
		q.hub.disconnectChannel(id)
		return
	}
	q.pending[id] = append(queue, msg)
	q.total++
	if len(queue) == 0 {
		q.wg.Go(func() { q.run(id) })
	}
}

func (q *deliveryQueue) run(id string) {
	for q.ctx.Err() == nil {
		q.mu.Lock()
		msg := q.pending[id][0]
		q.mu.Unlock()
		if q.hub.hasSubscribers(id) && !q.deliver(id, msg) {
			// Reconnecting clients recover even a missing final event via after_seq.
			q.hub.disconnectChannel(id)
		}
		q.mu.Lock()
		q.total--
		rest := q.pending[id][1:]
		if len(rest) == 0 {
			delete(q.pending, id)
			q.mu.Unlock()
			return
		}
		q.pending[id] = rest
		q.mu.Unlock()
	}
}

func (q *deliveryQueue) deliver(id, msg string) bool {
	for attempt := 0; attempt < 2; attempt++ {
		if attempt > 0 {
			select {
			case <-q.ctx.Done():
				return false
			case <-time.After(100 * time.Millisecond):
			}
		}
		select {
		case <-q.ctx.Done():
			return false
		case q.slots <- struct{}{}:
		}
		ctx, cancel := context.WithTimeout(q.ctx, 3*time.Second)
		m, err := q.load(ctx, id, msg)
		cancel()
		<-q.slots
		if err == nil {
			q.hub.publish(m)
			return true
		}
		if !databaseUnavailable(err) {
			break
		}
	}
	return false
}
