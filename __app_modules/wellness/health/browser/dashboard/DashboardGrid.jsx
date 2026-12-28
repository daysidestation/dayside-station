import React from 'react';
import { DashboardGrid as SharedGrid } from '../../../../../frontend/src/lib/dashboard/DashboardGrid.jsx';
import { catalog } from './geometry.js';
import './dashboard.scss';

const classes = {
  grid: 'health-dashboard-grid',
  tile: 'health-dashboard-tile',
  panel: 'health-dashboard-panel',
  summary: 'health-dashboard-summary',
  divider: 'health-trend-divider',
};

export function DashboardGrid(props) {
  return <SharedGrid {...props} namespace="health-dashboard" catalog={catalog} classes={classes} />;
}

export default DashboardGrid;
