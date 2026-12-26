import React from 'react';
import { Link, useLocation } from 'react-router-dom';
import { StateMessage } from '@/lib/ui';
import { ACCESS_HOME } from './accessLinks.js';
import { PROBLEM } from './words.js';
import './Access.scss';

/** An address under `/admin/access` that no page answers. It stays in the Access view and says so. */
export default function AccessNotFound() {
  const { pathname } = useLocation();
  return <div className="access access--entity">
    <h1 className="access__name">{pathname}</h1>
    <StateMessage state="empty" role="status" title={PROBLEM.noPage.title}
      detail={PROBLEM.noPage.detail}>
      <div className="access__actions"><Link to={ACCESS_HOME}>{PROBLEM.overview}</Link></div>
    </StateMessage>
  </div>;
}
