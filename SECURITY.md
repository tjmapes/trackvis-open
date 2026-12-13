# Security Policy

## Reporting a vulnerability

Please **do not** open a public issue for security problems.

Report privately using GitHub's **"Report a vulnerability"** button on this repository's Security tab (private vulnerability reporting). Include what you found, how to reproduce it, and the impact you foresee.

You can expect an acknowledgement within a few days. Please give us a reasonable window to fix the problem before disclosing it publicly.

## Scope

In scope: the code in this repository (the Express server, the editor, the export pipeline).

Out of scope: third-party services and libraries (report those upstream), and problems that only arise from a particular deployment's configuration.

TrackVis is designed to run on your own machine. If you expose it to a network, treat that as running a web server: keep it updated and never commit `.env` files.
