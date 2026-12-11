import {z} from 'zod';
import {PERSISTENCE_CODES,persistenceFail} from '../persistence/contract.js';

// Receipt routes of the fundraising pack (plan section 3). They are installed on a router mounted at /api/fundraising.
// Guards come from the caller: guards.read is an array of middleware, guards.write(roles) returns one.

const STAFF_ROLES=Object.freeze(['owner','admin','staff']);
const ADMIN_ROLES=Object.freeze(['owner','admin']);

const uuid=z.string().uuid();
const version=z.number().int().min(1).max(Number.MAX_SAFE_INTEGER);
const text=z.string().trim().min(1).max(2000);
const day=z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value=>{const parsed=new Date(`${value}T00:00:00Z`);return !Number.isNaN(parsed.getTime())&&parsed.toISOString().slice(0,10)===value;},'Use an actual valid calendar date.');
const extras={
  noncashDescription:text.optional(),benefitsDescription:text.optional(),benefitValueCents:z.number().int().min(0).max(1e12).optional(),
  benefitsAssessment:z.enum(['None provided','Provided']).optional(),revenueClassification:z.enum(['Contribution','Exchange payment']).optional()
};

const profileSchema=z.object({
  organizationName:z.string().trim().min(1).max(250),address:text,taxIdentifier:z.string().trim().min(1).max(100),signatureLabel:z.string().trim().min(1).max(250),
  customFooter:z.string().max(4000),approved:z.literal(true),expectedProfileVersion:z.number().int().min(0).max(Number.MAX_SAFE_INTEGER)
}).strict();
const prepareSchema=z.object({giftId:uuid,profileVersion:version,...extras}).strict();
const issueSchema=z.object({
  expectedVersion:version,snapshotSha256:z.string().regex(/^[a-f0-9]{64}$/),issueDate:day,channel:z.literal('print'),printed:z.literal(true),handSigned:z.literal(true)
}).strict();
const voidSchema=z.object({expectedVersion:version,reason:text}).strict();
const reissueSchema=z.object({reason:text,profileVersion:version,...extras}).strict();
const listSchema=z.object({
  status:z.enum(['prepared','issued','voided']).optional(),partyId:uuid.optional(),giftId:uuid.optional(),limit:z.string().regex(/^\d{1,3}$/).optional()
}).strict();

const parse=(schema,value,message='Request is invalid.')=>{
  const result=schema.safeParse(value);
  if(!result.success)persistenceFail(PERSISTENCE_CODES.INVALID,message);
  return result.data;
};
const parseId=value=>parse(uuid,value,'Receipt ID must be a UUID.');
const parseList=query=>{
  const {limit,...rest}=parse(listSchema,query??{},'Receipt query is invalid.');
  if(limit===undefined)return rest;
  const take=Number(limit);
  if(take<1||take>100)persistenceFail(PERSISTENCE_CODES.INVALID,'Limit must be between 1 and 100.');
  return {...rest,limit:take};
};
// Tenant, role and actor identity come from the authenticated session only; bodies and queries can never supply them.
const context=req=>({tenantId:req.productionSession.tenantId,actorRole:req.productionSession.membership.role,actorIdentityId:req.productionSession.identityId});

export function installFundraisingReceiptRoutes(router,{receiptService,guards}={}){
  if(!router||typeof router.get!=='function'||typeof router.post!=='function')throw new TypeError('Fundraising receipt routes require an Express router.');
  for(const method of ['getReceiptProfile','approveReceiptProfile','listReceipts','getReceipt','prepareReceipt','issueReceipt','voidReceipt','reissueReceipt']){
    if(!receiptService||typeof receiptService[method]!=='function')throw new TypeError(`Fundraising receipt routes require receiptService.${method}.`);
  }
  if(!guards||!Array.isArray(guards.read)||!guards.read.length||typeof guards.write!=='function')throw new TypeError('Fundraising receipt routes require guards.read and guards.write(roles).');
  const read=guards.read;
  const staff=guards.write(STAFF_ROLES),admin=guards.write(ADMIN_ROLES);
  if(!Array.isArray(staff)||!staff.length||!Array.isArray(admin)||!admin.length)throw new TypeError('guards.write(roles) must return a non-empty middleware array.');

  router.get('/receipt-profile',...read,async(req,res)=>res.json({profile:await receiptService.getReceiptProfile(context(req))}));
  router.post('/receipt-profile',...admin,async(req,res)=>res.status(201).json({profile:await receiptService.approveReceiptProfile({...parse(profileSchema,req.body),...context(req)})}));
  router.get('/receipts',...read,async(req,res)=>res.json({receipts:await receiptService.listReceipts({...parseList(req.query),...context(req)})}));
  router.get('/receipts/:receiptId',...read,async(req,res)=>res.json({receipt:await receiptService.getReceipt({receiptId:parseId(req.params.receiptId),...context(req)})}));
  router.post('/receipts',...staff,async(req,res)=>res.status(201).json({receipt:await receiptService.prepareReceipt({...parse(prepareSchema,req.body),...context(req)})}));
  router.post('/receipts/:receiptId/issue',...staff,async(req,res)=>{
    const receiptId=parseId(req.params.receiptId);
    res.json({receipt:await receiptService.issueReceipt({...parse(issueSchema,req.body),receiptId,...context(req)})});
  });
  router.post('/receipts/:receiptId/void',...staff,async(req,res)=>{
    const receiptId=parseId(req.params.receiptId);
    res.json({receipt:await receiptService.voidReceipt({...parse(voidSchema,req.body),receiptId,...context(req)})});
  });
  router.post('/receipts/:receiptId/reissue',...staff,async(req,res)=>{
    const receiptId=parseId(req.params.receiptId);
    res.status(201).json({receipt:await receiptService.reissueReceipt({...parse(reissueSchema,req.body),receiptId,...context(req)})});
  });
  return router;
}
