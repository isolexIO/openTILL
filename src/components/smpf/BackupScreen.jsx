import React from 'react';
import PhraseBackupScreen from './PhraseBackupScreen';
import LegacyBackupScreen from './LegacyBackupScreen';

export default function BackupScreen(props) {
  return props.mnemonic ? <PhraseBackupScreen {...props} /> : <LegacyBackupScreen {...props} />;
}
