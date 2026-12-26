import { PageTitle } from '../page-title';
import { EditorInfo, EditorList } from '../source/editor-list';
import { PageBody, PageHeader, Section } from '../ui/page';

/** What a user sets for the devtools themselves. */
export function Settings() {
  return (
    <>
      <PageHeader>
        <PageTitle>Settings</PageTitle>
      </PageHeader>
      <PageBody>
        <Section label="Open source in" info={<EditorInfo />}>
          <EditorList />
        </Section>
      </PageBody>
    </>
  );
}
