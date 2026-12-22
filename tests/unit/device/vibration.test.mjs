import { EventEmitter } from 'node:events'
import { expect, it, vi } from 'vitest'
import { simulateVibration } from '../../../__app_modules/wellness/fitness/services/fitness-controller/vibration-simulation.mjs'

it('uses only the injected vibration equipment and pulses the configured MQTT topic', async () => {
  const client = Object.assign(new EventEmitter(), { publish: vi.fn(), end: vi.fn() })
  const connect = vi.fn(() => client)
  const env = { MQTT_HOST: 'fixture.invalid', MQTT_PORT: '1990', FITNESS_SIM_EQUIPMENT: JSON.stringify([
    { id: 'other', sensor: { type: 'cadence', mqtt_topic: 'ignored' } },
    { id: 'step', sensor: { type: 'vibration', mqtt_topic: 'fixture/step' } }
  ]) }
  vi.useFakeTimers()
  try {
    const running = simulateVibration(['demo'], env, connect)
    client.emit('connect')
    const simulator = await running
    expect(connect).toHaveBeenCalledWith('mqtt://fixture.invalid:1990')
    expect(simulator.mode).toBe('demo')
    vi.advanceTimersByTime(100)
    expect(client.publish.mock.calls.map(([topic, data]) => [topic, JSON.parse(data).vibration]))
      .toEqual([['fixture/step', true], ['fixture/step', false]])
    simulator.stop()
    expect(client.end).toHaveBeenCalledOnce()
    expect(vi.getTimerCount()).toBe(0)
    await expect(simulateVibration([], {}, connect)).rejects.toThrow(/equipment/i)
    expect(connect).toHaveBeenCalledOnce()
  } finally {
    vi.useRealTimers()
  }
})
