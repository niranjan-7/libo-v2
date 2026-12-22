import {
  Entity,
  PrimaryColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  OneToOne,
  JoinColumn,
} from 'typeorm';
import { OrganizationEntity } from './organization.entity';

@Entity('tenant_database_registry')
export class TenantDatabaseRegistryEntity {
  @PrimaryColumn('uuid')
  organization_id!: string;

  @Column({ type: 'varchar', length: 100, unique: true })
  database_key!: string;

  @Column({ type: 'varchar', length: 255 })
  host!: string;

  @Column({ type: 'int', default: 5432 })
  port!: number;

  @Column({ type: 'varchar', length: 100 })
  database_name!: string;

  @Column({ type: 'varchar', length: 255 })
  secret_reference!: string;

  /** The number of the newest migration applied. '1.0.0' on entries older than this record. */
  @Column({ type: 'varchar', length: 50, default: '1.0.0' })
  schema_version!: string;

  /** PROVISIONING, HEALTHY or MIGRATION_FAILED. Only HEALTHY databases are used. */
  @Column({ type: 'varchar', length: 50, default: 'HEALTHY' })
  status!: string;

  @Column({ type: 'timestamptz', nullable: true })
  migrated_at!: Date | null;

  /** Why the last migration run failed; empty once one succeeds. */
  @Column({ type: 'text', nullable: true })
  last_error!: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at!: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at!: Date;

  @OneToOne(() => OrganizationEntity, (org) => org.registry, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'organization_id' })
  organization?: OrganizationEntity;
}
