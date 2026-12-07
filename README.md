# Archify + GraphFlow

An integrated full-stack architecture diagrammer, interactive code analysis workbench, and blast radius dependency simulator.

## Features

- **Interactive Diagrams & Code Analysis**: Render architecture, workflow, sequence, dataflow, ERD, class, tree, timeline, waterfall, and explainer diagrams. Trigger on-demand repository code analysis with 2D/3D dependency atlases and source readers.
- **Full-Stack AST Scanning**: Automatically scans React frontend components, Express API routes, backend services, and database access points.
- **What-If Blast Radius Simulation**: Simulate route removals, service failures, database outages, latency increases, and field renames to instantly evaluate failure propagation and UI component impacts.
- **Scenario Comparison & Evaluation**: Compare two failure scenarios side by side, measure precision/recall/F1 accuracy with the evaluation harness, and generate confidence-gated CI/PR comments.

## Getting Started

1. Install dependencies:
   ```bash
   npm install
   ```
2. Start the development server:
   ```bash
   npm run dev
   ```
3. Open `http://localhost:3000` in your browser.
