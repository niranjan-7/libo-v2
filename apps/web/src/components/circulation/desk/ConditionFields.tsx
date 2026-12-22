import React, { useState } from 'react';
import { CopyCondition } from '@library/contracts';
import { api } from '../../../api/client';
import { PhotoField } from '../../copy-care/PhotoField';
import { FormField, Select, TextInput } from '../../ui/Input';
import { useToast } from '../../ui/Toast';
import { useDeskIds } from './queries';

export interface ConditionRecord {
  condition: CopyCondition | '';
  note: string;
  photo: Blob | null;
}

const EMPTY: ConditionRecord = { condition: '', note: '', photo: null };

/** What staff noticed about a copy, and sending the photo once the checkout or return has gone through. */
export function useConditionRecord() {
  const { orgId, libraryId } = useDeskIds();
  const { showToast } = useToast();
  const [record, setRecord] = useState<ConditionRecord>(EMPTY);
  return {
    record,
    setRecord,
    reset: () => setRecord(EMPTY),
    body: {
      condition: record.condition || undefined,
      conditionNote: record.note.trim() || undefined,
      ...(record.photo ? { recordCondition: true } : {}),
    },
    sendPhoto: async (copyId: string | undefined, entryId: string | null | undefined) => {
      if (!record.photo || !copyId || !entryId) return;
      try {
        await api.copyCare.addPhoto(orgId!, libraryId!, copyId, entryId, record.photo);
      } catch (err) {
        showToast(`Everything else was saved, but the photo wasn't: ${(err as Error).message}`, 'error', 8000);
      }
    },
  };
}

export const ConditionFields: React.FC<{
  id: string;
  label: string;
  record: ConditionRecord;
  onChange: (record: ConditionRecord) => void;
}> = ({ id, label, record, onChange }) => (
  <>
    <FormField label={label} htmlFor={`${id}-condition`}>
      <Select
        id={`${id}-condition`}
        value={record.condition}
        onChange={(e) => onChange({ ...record, condition: e.target.value as CopyCondition | '' })}
      >
        <option value="">Same as before</option>
        <option value={CopyCondition.NEW}>New</option>
        <option value={CopyCondition.GOOD}>Good (ordinary wear)</option>
        <option value={CopyCondition.MINOR_WEAR}>Minor wear</option>
        <option value={CopyCondition.DAMAGED}>Damaged</option>
      </Select>
    </FormField>
    <FormField label="Note about its condition (optional)" htmlFor={`${id}-note`}>
      <TextInput id={`${id}-note`} maxLength={500} value={record.note} onChange={(e) => onChange({ ...record, note: e.target.value })} />
    </FormField>
    <PhotoField photo={record.photo} onChange={(photo) => onChange({ ...record, photo })} />
  </>
);
