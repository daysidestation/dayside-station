// frontend/src/screen-framework/panels/PanelRenderer.test.jsx
import { afterEach, describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import React from 'react';
import { PanelRenderer } from './PanelRenderer.jsx';

import { usePresentation } from '../runtime/Presentation.jsx';
import { ScreenProvider } from '../providers/ScreenProvider.jsx';
import { ScreenDataContext } from '../data/ScreenDataProvider.jsx';
import { WidgetWrapper } from '../widgets/WidgetWrapper.jsx';

import { MantineProvider } from '@mantine/core';
import { PublicAuthContext } from '../../../../frontend/src/modules/Auth/PublicAuthContext.jsx';
import { useWidgetHost } from '../../../../frontend/src/modules/Features/FeatureOff.jsx';

const fixtures = vi.hoisted(() => ({ widgets: new Map(), meta: new Map(), subscribe: vi.fn() }));
afterEach(() => {
  fixtures.widgets.clear();
  fixtures.meta.clear();
  fixtures.subscribe.mockReset();
});
vi.mock('../data/DataManager.js', () => ({ getDataManager: () => fixtures }));
// Mock widget registry
vi.mock('../widgets/registry.js', () => {
  const MockClock = () => <div data-testid="widget-clock">Clock</div>;
  const MockWeather = () => <div data-testid="widget-weather">Weather</div>;
  const MockFinance = () => <div data-testid="widget-finance">Finance</div>;

  const widgets = new Map([
    ['clock', MockClock],
    ['weather', MockWeather],
    ['finance', MockFinance],
  ]);

  return {
    getWidgetRegistry: () => ({
      get: (name) => fixtures.widgets.get(name) || widgets.get(name) || null,
      getMeta: name => ({ requires: [], optional: [], ...fixtures.meta.get(name) }),
      has: (name) => widgets.has(name),
    }),
  };
});

describe('PanelRenderer', () => {
  it('renders a single widget leaf node', () => {
    const node = { widget: 'clock', grow: 0 };
    render(<PanelRenderer node={node} />);
    expect(screen.getByTestId('widget-clock')).toBeTruthy();
  });

  it('renders nested panels with children', () => {
    const node = {
      direction: 'row',
      gap: '1rem',
      children: [
        { widget: 'clock', grow: 0 },
        { widget: 'weather', grow: 1 },
      ],
    };
    render(<PanelRenderer node={node} />);
    expect(screen.getByTestId('widget-clock')).toBeTruthy();
    expect(screen.getByTestId('widget-weather')).toBeTruthy();
  });

  it('applies flex properties to panel container', () => {
    const node = {
      direction: 'column',
      gap: '0.5rem',
      justify: 'center',
      align: 'flex-start',
      children: [{ widget: 'clock' }],
    };
    const { container } = render(<PanelRenderer node={node} />);
    const panel = container.firstChild;
    expect(panel.style.flexDirection).toBe('column');
    expect(panel.style.gap).toBe('0.5rem');
    expect(panel.style.justifyContent).toBe('center');
    expect(panel.style.alignItems).toBe('flex-start');
  });

  it('applies flex-grow/shrink/basis to widget wrapper', () => {
    const node = { widget: 'clock', grow: 0, shrink: 0, basis: '25%' };
    const { container } = render(<PanelRenderer node={node} />);
    const wrapper = container.firstChild;
    expect(wrapper.style.flexGrow).toBe('0');
    expect(wrapper.style.flexShrink).toBe('0');
    expect(wrapper.style.flexBasis).toBe('25%');
  });

  it('shares space by grow while preserving content sizing and explicit bases', () => {
    const node = { children: [
      { grow: 2, children: [{ widget: 'clock' }] },
      { widget: 'weather', grow: 1 },
      { widget: 'finance', grow: 1, basis: 'auto' },
      { widget: 'clock', grow: 0, basis: 0, id: 'zero' },
      { widget: 'clock', grow: 0, id: 'fixed' },
      { widget: 'clock', id: 'natural' },
    ] };
    const { container } = render(<PanelRenderer node={node} />);
    const items = Array.from(container.firstChild.children);
    expect(items.map(el => el.style.flexGrow)).toEqual(['2', '1', '1', '0', '0', '0']);
    expect(items.map(el => el.style.flexBasis)).toEqual(['0px', '0px', 'auto', '0px', 'auto', 'auto']);
  });

  it('respects a mixed explicit basis, a single growing child and empty containers', () => {
    const { container } = render(<PanelRenderer node={{ children: [
      { grow: 1, basis: '25%', children: null },
      { grow: 2, children: [{ widget: 'clock', grow: 1 }, { widget: 'weather' }] },
    ] }} />);
    const [fixed, growing] = container.firstChild.children;
    expect(fixed.style.flexBasis).toBe('25%');
    expect(growing.style.flexBasis).toBe('0px');
    expect(growing.firstChild.style.flexBasis).toBe('auto');
  });

  it('renders deeply nested panels (3 levels)', () => {
    const node = {
      direction: 'row',
      children: [
        {
          direction: 'column',
          children: [
            { widget: 'clock' },
            { widget: 'weather' },
          ],
        },
        { widget: 'finance' },
      ],
    };
    render(<PanelRenderer node={node} />);
    expect(screen.getByTestId('widget-clock')).toBeTruthy();
    expect(screen.getByTestId('widget-weather')).toBeTruthy();
    expect(screen.getByTestId('widget-finance')).toBeTruthy();
  });

  it('applies per-panel theme overrides as CSS custom properties', () => {
    const node = {
      widget: 'clock',
      theme: {
        'panel-bg': 'rgba(0, 40, 0, 0.6)',
        'accent-color': '#66bb6a',
      },
    };
    const { container } = render(<PanelRenderer node={node} />);
    const wrapper = container.firstChild;
    expect(wrapper.style.getPropertyValue('--screen-panel-bg')).toBe('rgba(0, 40, 0, 0.6)');
    expect(wrapper.style.getPropertyValue('--screen-accent-color')).toBe('#66bb6a');
  });

  it('skips unregistered widgets without crashing', () => {
    const node = {
      direction: 'row',
      children: [
        { widget: 'clock' },
        { widget: 'nonexistent' },
      ],
    };
    render(<PanelRenderer node={node} />);
    expect(screen.getByTestId('widget-clock')).toBeTruthy();
  });
});

function renderPanels(names) {
  const releases = {}, starts = {};
  for (const name of names) {
    releases[name] = vi.fn();
    starts[name] = 0;
    fixtures.meta.set(name, {feature:name});
    fixtures.widgets.set(name, function Probe() {
      const presentation = usePresentation();
      React.useEffect(() => {
        starts[name]++;
        presentation?.lifecycle.own(releases[name]);
      }, [presentation?.lifecycle]);
      return name;
    });
  }
  const node = { children:names.map(widget => ({widget})) };
  const panels = disabled => <PanelRenderer node={node} host={{
    featureOff: feature => feature === disabled ? {id:feature} : null,
  }} />;
  const view = render(panels());
  return {
    slot:name => view.container.querySelectorAll('.screen-widget')[names.indexOf(name)],
    release:name => releases[name], starts:name => starts[name],
    disable:name => view.rerender(panels(name)), enable:() => view.rerender(panels()),
  };
}

it('keeps a sibling alive when a feature turns off', async () => {
  const layout = renderPanels(['weekly-review', 'clock']);
  await layout.disable('weekly-review');
  expect(layout.slot('weekly-review').textContent).toMatch(/unavailable/i);
  expect(layout.release('weekly-review')).toHaveBeenCalledTimes(1);
  expect(layout.release('clock')).not.toHaveBeenCalled();
  await layout.enable('weekly-review');
  expect(layout.starts('weekly-review')).toBe(2);
});

it('shows School recovery only when it owns the entire screen', () => {
  const school = vi.fn(() => 'Class');
  fixtures.widgets.set('school', school);
  fixtures.meta.set('school', {feature:'school'});
  function Layout({sibling}) {
    const host = useWidgetHost();
    const children = [{children:[{widget:'school'}]}];
    if (sibling) children.push({widget:'weather'});
    return <PanelRenderer node={{children}} host={host} />;
  }
  const layout = sibling => <MantineProvider>
    <PublicAuthContext.Provider value={{featuresOff:[{id:'school', title:'School'}]}}>
      <Layout sibling={sibling} />
    </PublicAuthContext.Provider>
  </MantineProvider>;
  const view = render(layout(false));
  expect(screen.getByText('School is turned off')).toBeTruthy();
  view.rerender(layout(true));
  expect(screen.getByText('Unavailable')).toBeTruthy();
  expect(screen.getByText('Weather')).toBeTruthy();
  expect(school).not.toHaveBeenCalled();
});

it('isolates repeated keys and only closes the locally dismissible instance', async () => {
  const slots = {};
  const dismiss = vi.fn();
  fixtures.widgets.set('twice', function Probe({id}) {
    slots[id] = usePresentation().lifecycle;
    return id;
  });
  const children = [{widget:'twice', props:{id:'first', dismiss}}, {widget:'twice', props:{id:'second'}}];
  const view = render(<PanelRenderer node={{children}} />);
  expect(slots.first.signal).not.toBe(slots.second.signal);
  expect(slots.second.close).toBeUndefined();
  expect(await slots.first.close('ok')).toBe('closed');
  expect(dismiss).toHaveBeenCalledWith('ok');
  expect(slots.second.signal.aborted).toBe(false);
  view.unmount();
  expect(slots.second.signal.aborted).toBe(true);
});

it('keeps subscriptions current, restricts names, and survives optional source loss', () => {
  let data;
  const update = vi.fn(), hidden = vi.fn(), release = vi.fn();
  fixtures.meta.set('reader', {dataSources:['summary']});
  fixtures.widgets.set('reader', function Reader() {
    const presentation = usePresentation();
    data = presentation.data;
    React.useEffect(() => {
      presentation.lifecycle.own(release);
      data.subscribe('summary', update);
      data.subscribe('private', hidden);
    }, [presentation.lifecycle]);
    return String(data.read('summary'));
  });
  const layout = (summary, sources) =>
    <ScreenDataContext.Provider value={{summary, private:summary}}>
      <PanelRenderer node={{widget:'reader'}} host={{sources}} />
    </ScreenDataContext.Provider>;
  const view = render(layout(1));
  const first = data;
  expect(data.read('summary')).toBe(1);
  expect(data.read('private')).toBeUndefined();
  view.rerender(layout(2));
  expect(screen.getByText('2')).toBeTruthy();
  expect(first.read('summary')).toBe(2);
  expect(update).toHaveBeenCalledWith(2);
  expect(hidden).not.toHaveBeenCalled();
  view.rerender(layout(2, {}));
  expect(first.read('summary')).toBeUndefined();
  expect(update).toHaveBeenLastCalledWith(undefined);
  expect(release).not.toHaveBeenCalled();
  view.unmount();
  expect(release).toHaveBeenCalledTimes(1);
});

it('contains a failed placement and waits for permission even with MIDI available', () => {
  const play = vi.fn(() => 'Playing');
  fixtures.widgets.set('instrument', play);
  fixtures.meta.set('instrument', {requires:['midi']});
  const node = {children:[{widget:'instrument'}, {widget:'weather'}]};
  const layout = (room, bindings) => <PanelRenderer node={node} host={{bindings,
    checks:name => ({valid:true, enabled:true, access:true, supervised:true, room:name === 'weather' || room}),
  }} />;
  const view = render(layout(true, {}));
  expect(screen.getByText('Weather')).toBeTruthy();
  view.rerender(layout(null, {midi:{}}));
  expect(play).not.toHaveBeenCalled();
  view.rerender(layout(true, {midi:{}}));
  expect(screen.getByText('Playing')).toBeTruthy();
});

it('gates the wrapper loader and subscription and releases on disable', async () => {
  const load = vi.fn(async () => () => 'Loaded');
  const stop = vi.fn();
  fixtures.widgets.set('async', load);
  fixtures.meta.set('async', {feature:'async', defaultSource:'fixture'});
  fixtures.subscribe.mockReturnValue(stop);
  const widget = disabled => <WidgetWrapper name="async" host={{featureOff:() => disabled}} />;
  const view = render(widget(true));
  expect(load).not.toHaveBeenCalled();
  expect(fixtures.subscribe).not.toHaveBeenCalled();
  view.rerender(widget(false));
  expect(await screen.findByText('Loaded')).toBeTruthy();
  expect(fixtures.subscribe).toHaveBeenCalledTimes(1);
  view.rerender(widget(true));
  expect(stop).toHaveBeenCalledTimes(1);
});

it.each(['direct', 'provider', 'nested'])('keeps anonymous scopes with their widgets on removal and reorder (%s)', async mode => {
  const slots = {};
  fixtures.widgets.set('repeat', function Probe({label}) {
    slots[label] = usePresentation().lifecycle;
    return label;
  });
  const [first, second, third] = ['first', 'second', 'third'].map(label => ({
    widget: 'repeat', grow: 1, props: {label, dismiss: vi.fn()},
  }));
  const layout = children => {
    if (mode === 'direct') return <PanelRenderer node={{children}} />;
    const config = mode === 'nested' ? {children: [{id: 'group', children}]} : {children};
    return <ScreenProvider config={config}><PanelRenderer /></ScreenProvider>;
  };
  const view = render(layout([first, second, third]));
  const original = {...slots};
  view.rerender(layout([second, third]));
  expect(await original.first.close()).toBe('stale');
  expect(second.props.dismiss).not.toHaveBeenCalled();
  expect(slots.second.signal).toBe(original.second.signal);
  view.rerender(layout([third, second]));
  expect(slots.second.signal).toBe(original.second.signal);
  expect(slots.third.signal).toBe(original.third.signal);
  expect(await original.second.close()).toBe('closed');
  expect(second.props.dismiss).toHaveBeenCalledTimes(1);
  expect(third.props.dismiss).not.toHaveBeenCalled();
});

it('keeps a widget with incomplete capability metadata unavailable', () => {
  const load = vi.fn(() => null);
  fixtures.widgets.set('incomplete', load);
  fixtures.meta.set('incomplete', {requires: undefined});
  render(<PanelRenderer node={{widget:'incomplete'}} />);
  expect(screen.getByRole('status').textContent).toBe('Unavailable');
  expect(load).not.toHaveBeenCalled();
});
