import React, { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { LibraryFloorDto } from '@library/contracts';
import { api } from '../../../api/client';
import { useAuth } from '../../../context/AuthContext';
import { Button } from '../../ui/Button';
import { Dialog } from '../../ui/Dialog';
import { FormField, TextInput } from '../../ui/Input';
import { useToast } from '../../ui/Toast';
import { floorPlanKey } from './useFloorPlanData';

export const AddFloorDialog: React.FC<{
  isOpen: boolean;
  onClose: () => void;
  floorCount: number;
  libraryName?: string;
  onCreated: (floor: LibraryFloorDto) => void;
}> = ({ isOpen, onClose, floorCount, libraryName, onCreated }) => {
  const { currentOrg, currentLibrary } = useAuth();
  const orgId = currentOrg?.organization.organizationId;
  const libraryId = currentLibrary?.libraryId;
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const [newFloorNumber, setNewFloorNumber] = useState(1);
  const [newFloorName, setNewFloorName] = useState('Level 1 - Main Stacks');
  const [newCanvasWidth, setNewCanvasWidth] = useState(1000);
  const [newCanvasHeight, setNewCanvasHeight] = useState(700);

  useEffect(() => {
    if (!isOpen) return;
    setNewFloorNumber(floorCount + 1);
    setNewFloorName(floorCount === 0 ? 'Level 1 - Main Stacks' : `Level ${floorCount + 1} - Stacks`);
  }, [isOpen, floorCount]);

  const create = useMutation({
    mutationFn: () =>
      api.floorPlan.createFloor(orgId!, libraryId!, {
        floorNumber: newFloorNumber,
        name: newFloorName,
        canvasWidth: newCanvasWidth,
        canvasHeight: newCanvasHeight,
      }),
    onSuccess: async (created) => {
      showToast(`Floor ${created.floorNumber} created successfully`, 'success');
      queryClient.setQueryData<LibraryFloorDto[]>([...floorPlanKey(orgId, libraryId), 'floors'], (prev) => [
        ...(prev ?? []),
        created,
      ]);
      onClose();
      onCreated(created);
    },
    onError: (err: Error) => showToast(err.message || 'Failed to create floor', 'error'),
  });

  return (
    <Dialog
            isOpen={isOpen}
            onClose={onClose}
            title="Add Floor Level"
          >
            <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
              <p style={{ margin: 0, fontSize: '13px', color: 'var(--muted)' }}>
                Create a new floor level for <strong>{libraryName}</strong>. You will be able to design its spatial layout in the Floor Plan Studio.
              </p>

              <FormField label="Floor Level Number">
                <TextInput
                  type="number"
                  value={newFloorNumber}
                  onChange={(e) => setNewFloorNumber(parseInt(e.target.value, 10) || 1)}
                  min={1}
                />
              </FormField>

              <FormField label="Floor Name / Zone Description">
                <TextInput
                  value={newFloorName}
                  onChange={(e) => setNewFloorName(e.target.value)}
                  placeholder="e.g. Level 2 - Fiction & Media"
                />
              </FormField>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                <FormField label="Canvas Width (px)">
                  <TextInput
                    type="number"
                    value={newCanvasWidth}
                    onChange={(e) => setNewCanvasWidth(parseInt(e.target.value, 10) || 1000)}
                    min={200}
                    max={4000}
                  />
                </FormField>
                <FormField label="Canvas Height (px)">
                  <TextInput
                    type="number"
                    value={newCanvasHeight}
                    onChange={(e) => setNewCanvasHeight(parseInt(e.target.value, 10) || 700)}
                    min={200}
                    max={4000}
                  />
                </FormField>
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '12px' }}>
                <Button variant="secondary" onClick={onClose} disabled={create.isPending}>
                  Cancel
                </Button>
                <Button variant="primary" onClick={() => create.mutate()} disabled={create.isPending}>
                  {create.isPending ? 'Creating...' : 'Create Floor & Open Studio'}
                </Button>
              </div>
            </div>
          </Dialog>
  );
};
