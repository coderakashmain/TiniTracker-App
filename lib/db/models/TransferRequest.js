import { DataTypes } from 'sequelize';
import sequelize from '../sequelize.js';

// One hospital asking another to hand over a patient. The patient only moves
// when the hospital that has the patient approves.
const TransferRequest = sequelize.isDefined('TransferRequest')
  ? sequelize.model('TransferRequest')
  : sequelize.define('TransferRequest', {
      from_hospital_id:  { type: DataTypes.INTEGER, allowNull: false },   // has the patient
      to_hospital_id:    { type: DataTypes.INTEGER, allowNull: false },   // is asking
      whatsapp_number:   { type: DataTypes.STRING(20), allowNull: false },
      patient_name:      { type: DataTypes.STRING(150), allowNull: false }, // as typed by the asking hospital
      patient_type:      { type: DataTypes.ENUM('pregnant', 'immunization'), allowNull: false },
      patient_id:        { type: DataTypes.INTEGER },                     // filled on approval
      status:            { type: DataTypes.ENUM('pending', 'approved', 'declined', 'cancelled'), allowNull: false, defaultValue: 'pending' },
      requested_by:      { type: DataTypes.INTEGER },
      requested_by_name: { type: DataTypes.STRING(100) },
      decided_by:        { type: DataTypes.INTEGER },
      decided_at:        { type: DataTypes.DATE },
    }, {
      tableName: 'transfer_requests',
      timestamps: true,
      indexes: [
        { name: 'transfer_from_idx', fields: ['from_hospital_id', 'status'] },
        { name: 'transfer_to_idx',   fields: ['to_hospital_id', 'status'] },
      ],
    });

export default TransferRequest;
