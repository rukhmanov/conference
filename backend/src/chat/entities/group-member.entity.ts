import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  Index,
} from 'typeorm';

export type GroupMemberRole = 'admin' | 'member';

@Entity('group_members')
@Index(['groupId', 'userId'], { unique: true })
export class GroupMember {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @Column('uuid')
  groupId: string;

  @Index()
  @Column('varchar', { length: 255 })
  userId: string;

  @Column('varchar', { length: 16 })
  role: GroupMemberRole;

  @CreateDateColumn({ type: 'timestamp' })
  joinedAt: Date;
}

