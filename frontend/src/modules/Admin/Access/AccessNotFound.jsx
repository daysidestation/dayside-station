import React from 'react';
import { Link, useLocation } from 'react-router-dom';
import { StateMessage } from '@/lib/ui';
import { ACCESS_HOME } from './accessLinks.js';
import './Access.scss';

/** An address under `/admin/access` that no page answers. It stays in the Access view and says so. */
export default function AccessNotFound() {
  const { pathname } = useLocation();
  return <div className="access access--entity">
    <h1 className="access__name">{pathname}</h1>
    <StateMessage state="empty" role="status" title="There is no Access page at this address"
      detail="Pages here are for one API, UI view, permission, role, person, shared screen or background service. The address may be mistyped, or it may be an old link.">
      <div className="access__actions"><Link to={ACCESS_HOME}>Search the access model</Link></div>
    </StateMessage>
  </div>;
}
