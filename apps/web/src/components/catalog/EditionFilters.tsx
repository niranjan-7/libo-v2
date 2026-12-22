import React from 'react';
import { CatalogFacetsDto } from '@library/contracts';
import { FormField, Select, TextInput } from '../ui/Input';

export interface EditionFilter {
  language: string;
  format: string;
  yearFrom: string;
  yearTo: string;
}

const any = (names: string[]) => [{ value: '', label: 'Any' }, ...names.map((name) => ({ value: name, label: name }))];

/** Language, format and year of publication, from what this catalog has. */
export const EditionFilters: React.FC<{ facets?: CatalogFacetsDto; value: EditionFilter; onChange: (value: EditionFilter) => void }> = ({ facets, value, onChange }) => {
  const set = (field: keyof EditionFilter) => (e: { target: { value: string } }) => onChange({ ...value, [field]: e.target.value });
  const year = (field: 'yearFrom' | 'yearTo', label: string, example?: number) => (
    <FormField label={label} htmlFor={`filter-${field}`}>
      <TextInput
        id={`filter-${field}`}
        type="number"
        inputMode="numeric"
        min={1}
        max={9998}
        placeholder={example ? String(example) : undefined}
        value={value[field]}
        onChange={set(field)}
      />
    </FormField>
  );
  return (
    <div className="two-fields" role="group" aria-label="More filters">
      <FormField label="Language" htmlFor="filter-language">
        <Select id="filter-language" value={value.language} onChange={set('language')} options={any(facets?.languages ?? [])} />
      </FormField>
      <FormField label="Format" htmlFor="filter-format">
        <Select id="filter-format" value={value.format} onChange={set('format')} options={any(facets?.formats ?? [])} />
      </FormField>
      {year('yearFrom', 'Published from', facets?.years?.from)}
      {year('yearTo', 'Published up to', facets?.years?.to)}
    </div>
  );
};
