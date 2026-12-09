'use strict';
// Throwaway posts for the discovery tests. They are written in every historical shape:
// legacy posts with no `categories` field, posts with explicit (and explicitly empty)
// categories, identical timestamps, and drafts that are featured in advance.
const at = (d) => `2026-${d}T10:00:00.000Z`;
const post = (id, title, tags, d, extra = {}) => ({
  id, title, summary: extra.summary || `${title} summary`, tags, content: `Body of ${id}`, readTime: extra.readTime || '4 min read',
  createdAt: at(d), updatedAt: at(d), ...extra,
});

const POSTS = [
  post('k1', 'Kernel scheduler', ['Linux Kernel', 'C'], '05-01', { summary: 'Gang scheduling with IPIs', readTime: '12 min read' }),
  post('k2', 'Kernel tracing', ['Linux Kernel'], '06-01', { summary: 'eBPF probes' }),
  post('g1', 'Agent evals', ['GenAI', 'Python'], '07-01', { summary: 'LLM judge', readTime: '14 min read' }),
  post('n1', 'Congestion control', ['Networking'], '08-01', { summary: 'TCP Cubic' }),
  post('m1', 'Off topic', ['Movies'], '09-01', { summary: 'films' }),
  post('t-a', 'Tie A', ['C'], '04-01'),
  post('t-b', 'Tie B', ['C'], '04-01'),
  post('t-c', 'Tie C', ['C'], '04-01'),
  post('e1', 'Explicit categories', ['C'], '03-01', { categories: ['hpc'] }),
  post('e2', 'Explicitly uncategorised', ['Linux Kernel'], '02-01', { categories: [] }),
  post('d1', 'Hidden draft', ['GenAI', 'DraftOnly'], '10-01', { summary: 'secret plans', published: false, featured: true, featuredOrder: 1, categories: ['gpus-cuda'] }),
  post('d2', 'Second draft', ['Networking'], '10-02', { summary: 'unreleased', published: false, featured: true, featuredOrder: 3 }),
];

const DRAFT_MARKERS = ['Hidden draft', 'Second draft', 'secret plans', 'unreleased', 'DraftOnly', '"d1"', '"d2"'];

module.exports = { POSTS, DRAFT_MARKERS, at };
