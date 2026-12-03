import mongoose from 'mongoose';

const schoolSchema = new mongoose.Schema(
    {
        name: { type: String, required: true, trim: true, maxlength: 150 },
        subdomain: {
            type: String,
            required: true,
            unique: true,
            lowercase: true,
            trim: true,
            match: /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/,
        },
        status: { type: String, enum: ['active', 'suspended'], default: 'active', index: true },
        plan: { type: String, default: 'basic' },
        features: { type: [String], default: [] },
    },
    { timestamps: true },
);

export const School = mongoose.models.School ?? mongoose.model('School', schoolSchema);