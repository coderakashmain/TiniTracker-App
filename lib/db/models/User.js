import { DataTypes } from 'sequelize';
import sequelize from '../sequelize.js';

const User = sequelize.isDefined('User')
  ? sequelize.model('User')
  : sequelize.define('User', {
      hospital_id:    { type: DataTypes.INTEGER, allowNull: false },
      name:           { type: DataTypes.STRING(100), allowNull: false },
      email:          { type: DataTypes.STRING(100), allowNull: false, unique: true },
      password_hash:  { type: DataTypes.STRING(255), allowNull: false },
      role:                  { type: DataTypes.STRING(64), defaultValue: 'staff' },
      force_password_change: { type: DataTypes.BOOLEAN, defaultValue: false },
      // Goes up on every password change; older session tokens stop working.
      token_version:         { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
      is_blocked:            { type: DataTypes.BOOLEAN, defaultValue: false },
      // 'hospital' or 'platform': a hospital can only switch its own ones back on.
      blocked_by:            { type: DataTypes.STRING(10), allowNull: true },
      // Bell notifications up to this id count as read ("Mark all read").
      notifs_read_upto:      { type: DataTypes.INTEGER, allowNull: true },
    }, { tableName: 'users', timestamps: true });

export default User;
