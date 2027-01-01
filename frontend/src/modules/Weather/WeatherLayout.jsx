const column = { display: 'flex', flexDirection: 'column', alignItems: 'center' };

/** Two halves: the sky and the air. The reading and its loading shape share it, so neither moves the other. */
export function WeatherLayout({ icon, temperature, description, air, airLabel, airQuality, decorative = false }) {
  return (
    <table aria-hidden={decorative || undefined}
      style={{
        width: '100%',
        tableLayout: 'fixed',
        textAlign: 'center',
        fontSize: '1.2rem',
        lineHeight: '1',
        borderCollapse: 'collapse',
        marginTop: '-1.5rem',
        marginBottom: '-1rem',
      }}
    >
      <tbody>
        <tr>
          <td style={{ padding: '1rem', border: '0', textAlign: 'center' }}>
            <div style={column}>
              <div style={{ width: '100px', height: '100px', margin: '-2ex' }}>{icon}</div>
              <div style={{ fontSize: '2.5rem', fontWeight: 'bold', marginBottom: '0.2rem' }}>{temperature}</div>
              <div>{description}</div>
            </div>
          </td>
          <td style={{ padding: '1rem', border: '0 solid #ddd' }}>
            <div style={column}>
              <div style={{ width: '3rem', height: '3rem' }}>{air}</div>
              <div>{airLabel}</div>
              <div style={{ fontSize: '3rem', fontWeight: 'bold' }}>{airQuality}</div>
            </div>
          </td>
        </tr>
      </tbody>
    </table>
  );
}
