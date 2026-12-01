import type { Request, Response } from "express";
import {
  archivePropFirm,
  createPropFirm,
  deletePropFirmPermanently,
  getPropFirm,
  listPropFirms,
  setPropFirmActivation,
  updatePropFirm
} from "./prop-firms.service";
import type { PropFirmInput, PropFirmListQuery } from "./prop-firms.validation";
import { uploadObject } from "../../../services/storage.service";

function getAdminId(req: Request, res: Response): string | null {
  const adminId = req.admin?.sub;
  if (!adminId) {
    res.status(401).json({ success: false, message: "Authentication required" });
    return null;
  }
  return adminId;
}

function getRouteId(req: Request): string {
  const value = req.params.id;
  return Array.isArray(value) ? value[0] ?? "" : value ?? "";
}

// Response contracts mirror propFirmsService in the frontend.
export async function listPropFirmsController(req: Request, res: Response): Promise<void> {
  const result = await listPropFirms(req.query as unknown as PropFirmListQuery);
  res.json(result);
}

export async function getPropFirmController(req: Request, res: Response): Promise<void> {
  const firm = await getPropFirm(getRouteId(req));
  res.json(firm);
}

export async function createPropFirmController(req: Request, res: Response): Promise<void> {
  const adminId = getAdminId(req, res);
  if (!adminId) return;
  const firm = await createPropFirm(req.body as PropFirmInput, adminId);
  res.status(201).json(firm);
}

export async function updatePropFirmController(req: Request, res: Response): Promise<void> {
  const adminId = getAdminId(req, res);
  if (!adminId) return;
  const firm = await updatePropFirm(getRouteId(req), req.body as PropFirmInput, adminId);
  res.json(firm);
}

export async function activatePropFirmController(req: Request, res: Response): Promise<void> {
  const adminId = getAdminId(req, res);
  if (!adminId) return;
  const firm = await setPropFirmActivation(
    getRouteId(req),
    (req.body as { isActive: boolean }).isActive,
    adminId
  );
  res.json(firm);
}

export async function archivePropFirmController(req: Request, res: Response): Promise<void> {
  const adminId = getAdminId(req, res);
  if (!adminId) return;
  await archivePropFirm(getRouteId(req), adminId);
  res.status(204).send();
}

export async function deletePropFirmPermanentlyController(req: Request, res: Response): Promise<void> {
  const adminId = getAdminId(req, res);
  if (!adminId) return;
  await deletePropFirmPermanently(getRouteId(req), adminId);
  res.status(204).send();
}

export async function uploadPropFirmLogoController(req: Request, res: Response): Promise<void> {
  if (!req.file) {
    res.status(400).json({ success: false, message: "Logo file is required" });
    return;
  }
  const uploaded = await uploadObject(req.file, "prop-firm-logos");
  // Frontend expects { url } directly.
  res.status(201).json({ url: uploaded.url });
}
