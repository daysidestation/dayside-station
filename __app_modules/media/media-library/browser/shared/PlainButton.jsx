// A button whose look comes entirely from the caller's class: a row, a tile,
// a title that opens something. It is the shared Button in its `bare` form
// (house focus ring, disabled and busy semantics), with the native button
// chrome cleared so the class starts from nothing.
import React, { forwardRef } from 'react';
import { Button } from '@/lib/ui/Button.jsx';
import "./PlainButton.scss";

export const PlainButton = forwardRef(function PlainButton({ className = '', ...rest }, ref) {
  return <Button bare ref={ref} {...rest} className={`media-plain ${className}`.trim()} />;
});

export default PlainButton;
