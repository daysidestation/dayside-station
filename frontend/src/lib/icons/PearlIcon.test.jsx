import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import PearlIcon from './PearlIcon.jsx';

const svgOf = (props) => render(<PearlIcon {...props} />).container.querySelector('svg');
const fills = (props) => [...svgOf(props).querySelectorAll('[fill]')].map((n) => n.getAttribute('fill')).join();

describe('PearlIcon', () => {
  it('is decorative by default and an image when labelled', () => {
    expect(svgOf().getAttribute('class')).toBe('pearl-icon');
    expect(svgOf().getAttribute('aria-hidden')).toBe('true');
    const named = svgOf({ label: 'one pearl', className: 'big', size: 40 });
    expect([named.getAttribute('role'), named.getAttribute('aria-label')]).toEqual(['img', 'one pearl']);
    expect([named.getAttribute('class'), named.getAttribute('width')]).toEqual(['pearl-icon big', '40']);
  });

  it('each finish has its own colours; an unknown one is a plain pearl', () => {
    const looks = [null, 'bronze', 'silver', 'gold', 'diamond'].map((finish) => fills({ finish }));
    expect(new Set(looks).size).toBe(5);
    expect(fills({ finish: 'plastic' })).toBe(looks[0]);
  });

  it('a diamond finish has a spark: it does not rest on colour alone', () => {
    expect(svgOf({ finish: 'diamond' }).querySelectorAll('path')).toHaveLength(1);
    expect(svgOf({ finish: 'gold' }).querySelectorAll('path')).toHaveLength(0);
  });

  it('has no ids and no gradients', () => {
    const { container } = render(<div><PearlIcon label="a" finish="diamond" /><PearlIcon label="b" /></div>);
    expect(container.querySelectorAll('[id], linearGradient, radialGradient')).toHaveLength(0);
  });
});
