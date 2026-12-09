import { Spacer, Text } from 'ink';
import { LANGUAGES } from '../lib/workspace.js';
import { useApp } from './context.js';
import { C, Keys, TitleBar } from './kit.js';
import { Menu } from './Menu.js';
import { Screen } from './Screen.js';
import { StatusLine } from './StatusLine.js';

export function LangPicker() {
  const { config, setConfig, back } = useApp();
  return (
    <Screen>
      <TitleBar section="Language" info="used for new solution files" />
      <Text> </Text>
      <Menu
        items={LANGUAGES.map((lang) => ({
          label: lang.name,
          hint: lang.slug === config.lang ? 'current' : undefined,
        }))}
        initial={LANGUAGES.findIndex((lang) => lang.slug === config.lang)}
        onSelect={(index) => {
          setConfig({ ...config, lang: LANGUAGES[index]!.slug });
          back();
        }}
        onCancel={back}
      />
      <Spacer />
      <Keys
        items={[
          ['↑↓', 'move'],
          ['enter', 'choose'],
          ['esc', 'cancel'],
        ]}
      />
      <StatusLine />
    </Screen>
  );
}
