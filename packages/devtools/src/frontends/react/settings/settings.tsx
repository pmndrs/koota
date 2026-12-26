import { useActions, useHas, useTrait, useWorld } from '@koota/react';
import { useEffect } from 'react';
import { panelActions } from '../../../panel/actions';
import { Scale } from '../../../panel/traits';
import { recordingActions } from '../../../systems/actions';
import { RecordsSystems } from '../../../systems/traits';
import { keptSettings } from '../kept';
import { PageTitle } from '../page-title';
import { useEditorChoice } from '../source/use-editor-choice';
import { Info, InfoText } from '../ui/info';
import { PageBody, PageHeader } from '../ui/page';
import { usePanel } from '../use-panel';
import { PercentSetting, PickSetting, SwitchSetting } from './setting';

/** What a user sets for the devtools themselves. */
export function Settings() {
  const { setScale } = useActions(panelActions);
  const { setRecording } = useActions(recordingActions);
  const { choice, hasLooked, detect } = useEditorChoice();

  useEffect(() => {
    void detect();
    // Once for each visit, since the user may have opened another one.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <>
      <PageHeader narrow>
        <PageTitle>Settings</PageTitle>
      </PageHeader>
      <PageBody narrow>
        <PickSetting unset={hasLooked ? 'Ask' : undefined} {...choice} />
        <PercentSetting
          label="Scale"
          value={useTrait(usePanel(), Scale)!.value}
          min={0.5}
          max={3}
          onEdit={(scale) => {
            setScale(scale);
            keptSettings.keep({ scale });
          }}
        />
        <SwitchSetting
          label="Record systems"
          info={
            <Info label="About recording">
              <InfoText>
                Times every system and sees what it changes. This takes about half a microsecond for
                each call while the panel is on the page, so turn it off to profile your app. The
                systems tab then only lists them.
              </InfoText>
            </Info>
          }
          on={useHas(useWorld(), RecordsSystems)}
          onSwitch={(recordsSystems) => {
            setRecording(recordsSystems);
            keptSettings.keep({ recordsSystems });
          }}
        />
      </PageBody>
    </>
  );
}
