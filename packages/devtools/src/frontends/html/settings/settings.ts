import { panelActions } from '../../../panel/actions';
import { getPanel } from '../../../panel/panel';
import { Scale } from '../../../panel/traits';
import { recordingActions } from '../../../systems/actions';
import { RecordsSystems } from '../../../systems/traits';
import { keptSettings } from '../kept';
import { PageTitle } from '../page-title';
import { getDevtools } from '../panel';
import { getEditorChoice } from '../source/editor-choice';
import { Info, InfoText } from '../ui/info';
import { PageBody, PageHeader } from '../ui/page';
import type { Child } from '../ui/view';
import { PercentSetting, PickSetting, SwitchSetting } from './setting';

/** What a user sets for the devtools themselves. */
export function Settings(): Child {
  const world = getDevtools();
  const panel = getPanel(world);
  const { setScale } = panelActions(world);
  const { setRecording } = recordingActions(world);
  const { choice, hasLooked, detect } = getEditorChoice();
  // Once for each visit, since the user may have opened another one.
  void detect();

  return [
    PageHeader({ narrow: true }, PageTitle('Settings')),
    PageBody({ narrow: true }, () => [
      PickSetting({ ...choice, unset: () => (hasLooked() ? 'Ask' : '') }),
      PercentSetting({
        label: 'Scale',
        value: () => world.get(panel, Scale)!.value,
        min: 0.5,
        max: 3,
        onEdit: (scale) => {
          setScale(scale);
          keptSettings.keep({ scale });
        },
      }),
      SwitchSetting({
        label: 'Record systems',
        info: Info('About recording', () =>
          InfoText(
            'Times every system and counts what it spawns and destroys. This takes about a quarter ',
            'of a microsecond for each call while the panel is on the page, so turn it off to ',
            'profile your app. The systems tab then only lists them.'
          )
        ),
        on: () => world.has(RecordsSystems),
        onSwitch: (recordsSystems) => {
          setRecording(recordsSystems);
          keptSettings.keep({ recordsSystems });
        },
      }),
    ]),
  ];
}
