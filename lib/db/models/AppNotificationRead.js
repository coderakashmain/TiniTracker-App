import { DataTypes } from 'sequelize';
import sequelize from '../sequelize.js';

// One row per bell notification a person opened. "Mark all read" is stored as
// one number on the user instead (users.notifs_read_upto).
const AppNotificationRead = sequelize.isDefined('AppNotificationRead')
  ? sequelize.model('AppNotificationRead')
  : sequelize.define('AppNotificationRead', {
      user_id:         { type: DataTypes.INTEGER, allowNull: false, primaryKey: true },
      notification_id: { type: DataTypes.INTEGER, allowNull: false, primaryKey: true },
    }, {
      tableName:  'app_notification_reads',
      timestamps: false,
    });

export default AppNotificationRead;
