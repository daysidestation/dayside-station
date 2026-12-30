import React from 'react';
import { Button } from '@mantine/core';
import { loadErrorMessage, LOAD_ERROR_RETRY_LABEL } from "./loadErrorCopy.js";
import { SignInButton, useReadAfterSignIn } from './ReadSlot.jsx';
import { refusalOf } from './refusal.js';

// A failed row/list/search: one quiet line and a normal-size secondary
// button, in the place the content would have been. Never the error text.
// Refused (a 401 or a 403) is not failed: Sign in, or why not, and no Retry.
export function LoadErrorLine({ kind = 'section', error = null, onRetry, testId, retryTestId, className = '' }) {
  const refusal = refusalOf(error);
  useReadAfterSignIn(refusal, onRetry);
  return (
    <div className={`media-load-error ${className}`.trim()} role="alert" data-testid={testId}>
      <span className="media-load-error__text">{loadErrorMessage(kind, error)}</span>
      {refusal === 'signed-out' && <SignInButton />}
      {!refusal && typeof onRetry === 'function' && (
        <Button variant="default" size="md" className="media-load-error__retry"
          data-testid={retryTestId} onClick={onRetry}>
          {LOAD_ERROR_RETRY_LABEL}
        </Button>
      )}
    </div>
  );
}

export default LoadErrorLine;
