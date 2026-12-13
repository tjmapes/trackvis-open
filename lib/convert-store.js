'use strict';

// In-memory store for MP4 convert jobs.
//
// Jobs live only as long as the server process: a restart drops every
// pending or finished job, and the client reports that as "the server
// restarted" (see SERVER_TOKEN in server.js and public/export-pipeline.js).

const { unlink } = require('fs');

const JOB_TTL_MS = 30 * 60 * 1000;

const _map = new Map();

function _unlinkQuiet(p) { if (p) unlink(p, () => {}); }

function getJob(id) {
  return _map.get(id);
}

function createJob(data) {
  _map.set(data.id, { ...data });
}

function updateJob(id, fields) {
  const job = _map.get(id);
  if (job) Object.assign(job, fields);
}

function deleteJob(id) {
  _map.delete(id);
}

// Drops jobs older than the TTL and deletes any output file they left behind
// (an export that finished but was never downloaded).
function purgeStaleJobs(now = Date.now()) {
  const cutoff = now - JOB_TTL_MS;
  for (const [id, job] of _map.entries()) {
    if (job.createdAt < cutoff) {
      _unlinkQuiet(job.outputPath);
      _map.delete(id);
    }
  }
}

module.exports = {
  JOB_TTL_MS,
  getJob,
  createJob,
  updateJob,
  deleteJob,
  purgeStaleJobs,
};
