# People on equipment

Anybody can be put on, swapped or taken off any machine by touch. It lasts for the day and never changes the household
configuration.

## On the screen

- **A bike, roller or rope** in the sidebar: tap its row, or its line inside a rider's card.
- **The step mat and the punching ball**: tap their card.
- **Anything else**, and any machine that is not sending: Settings, then **Equipment** (`EquipmentSheet.jsx`). It is the
  only way onto equipment without a card, such as a punching bag or a pull-up bar.

All of them open the same picker (`EquipmentPicker.jsx`): people in the workout first, then the household, then family
and friends. Nobody needs a heart-rate strap to be picked. "Take … off" leaves the machine empty.

## How long it lasts

| How somebody got on | Lasts |
|---|---|
| `rider:` in the equipment configuration | The usual rider, every day |
| A touch on a bike, roller, rope or the Equipment list, and the cycle game's lobby | The rest of the day, across workouts and page reloads |
| A touch on the step mat or the punching ball | One workout |
| A button on the machine (`rider_select`) | One workout |
| A game's own seating | One workout |

A touch beats the usual rider, and so does taking somebody off: a configured rider who was taken off is not put back
until tomorrow, or until somebody taps them on again. A person is on one machine at a time.

A mat pick, a machine button or a game can borrow somebody who was put on a machine by touch. They are back on it when the
workout ends. The cycle game's idle sweep leaves touch choices alone. An unnamed guest lasts one workout, because the next
guest may wear the same strap.

The usual riders return at midnight, or when the workout running at midnight ends.

Touch choices are kept in this screen's browser storage (`fitness.rider-choices.v1`, `RiderChoices.js`) with the day they
were made; another day's are dropped. The saved workout carries them as `metadata.equipment_riders`, so a reloaded
workout resumes with the same people. Nothing is written to the household configuration.

## Effects

- A pedalling challenge follows the machine: see [governance](./governance-engine.md), "Rider changes".
- Steps and punches are credited to the person on the mat or ball. A saved workout does not credit a bike's distance to a
  person.

Changes log `equipment_rider` with the machine, the person before and after, and the source.

## Checks

`node tests/_infrastructure/harnesses/fitness-sidebar-layout.mjs --only=equipment --out-dir <folder>` taps through it in a
real browser at the garage's size and keeps pictures.
