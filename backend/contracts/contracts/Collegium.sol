// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.28;

import {Ownable, Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

/// Co-owned fine-tuned models: members upload data off-chain, an approved vault trains and scores them,
/// and every paid question is split 95% to members by share, 5% to the platform.
contract Collegium is Ownable2Step, EIP712, ReentrancyGuard {
    using SafeERC20 for IERC20;

    enum Status { Training, Closed }
    enum JoinPolicy { Open, Approval }
    enum MemberStatus { None, Applied, Member, Rejected }

    struct CreateParams {
        string name; string domain; string description; string baseModel;
        address payToken; address vault; uint256 queryPrice; JoinPolicy joinPolicy;
    }

    struct Model {
        address creator; address payToken; address vault; Status status; JoinPolicy joinPolicy;
        uint32 rounds; uint32 members; uint64 queries; uint64 createdAt;
        uint32 baseEvalMilli; uint32 evalMilli; bytes32 vaultCodeHash; bytes32 adapterHash;
        uint256 queryPrice; uint256 totalShares; uint256 accPerShare; uint256 totalRevenue; uint256 creatorPending;
        string name; string domain; string description; string baseModel;
    }

    struct Contributor {
        MemberStatus status; uint32 rounds; uint64 lastImprovementMicro; uint64 appliedAt; uint64 joinedAt;
        uint256 shares; uint256 pending; uint256 rewardDebt;
    }

    struct RoundRecord { uint32 round; uint32 evalMilli; uint64 timestamp; bytes32 adapterHash; uint256 sharesMinted; }
    struct Result { address account; uint64 improvementMicro; }
    struct RoundPayload {
        uint256 modelId; uint32 round; bytes32 adapterHash; uint32 baseEvalMilli; uint32 evalMilli; Result[] results;
    }

    address public constant ETH = address(0);
    uint256 public constant PLATFORM_FEE_BPS = 500;
    uint256 public constant MAX_MEMBERS = 256;
    uint256 public constant MAX_APPLICANTS = 512;
    uint64 public constant MAX_IMPROVEMENT_MICRO = 100_000_000; // per member per round
    uint256 private constant ACC = 1e18;

    bytes32 public constant RESULT_TYPEHASH = keccak256("Result(address account,uint64 improvementMicro)");
    bytes32 public constant ROUND_TYPEHASH = keccak256(
        "Round(uint256 modelId,uint32 round,bytes32 adapterHash,uint32 baseEvalMilli,uint32 evalMilli,Result[] results)Result(address account,uint64 improvementMicro)"
    );

    Model[] private _models;
    mapping(uint256 => mapping(address => Contributor)) private _contributors;
    mapping(uint256 => address[]) private _members;
    mapping(uint256 => address[]) private _applicants;
    mapping(uint256 => RoundRecord[]) private _rounds;
    mapping(uint256 => mapping(uint32 => Result[])) private _roundResults;

    mapping(address => bool) public allowedToken;
    mapping(address => bytes32) public approvedVault; // vault signer => approved code hash
    mapping(address => uint256) public platformFees;

    event ModelCreated(uint256 indexed modelId, address indexed creator, string name, string baseModel, address payToken);
    event Applied(uint256 indexed modelId, address indexed account, string note);
    event MemberDecided(uint256 indexed modelId, address indexed account, bool accepted, address indexed by);
    event JoinPolicyChanged(uint256 indexed modelId, JoinPolicy joinPolicy);
    event PriceChanged(uint256 indexed modelId, uint256 queryPrice);
    event VaultChanged(uint256 indexed modelId, address vault, bytes32 codeHash);
    event ModelClosed(uint256 indexed modelId);
    event QueryPaid(uint256 indexed modelId, address indexed payer, bytes32 indexed queryHash, uint256 amount, uint256 toOwners, uint256 platformFee, string source);
    event ContributorScored(uint256 indexed modelId, uint32 indexed round, address indexed account, uint64 improvementMicro);
    event RoundSubmitted(uint256 indexed modelId, uint32 round, uint32 evalMilli, uint256 sharesMinted);
    event Withdrawn(uint256 indexed modelId, address indexed account, uint256 amount);
    event TokenAllowed(address indexed token, bool allowed);
    event VaultApproved(address indexed vault, bytes32 codeHash);
    event PlatformFeesWithdrawn(address indexed token, address indexed to, uint256 amount);

    error AlreadyApplied(); error BadField(); error BadSignature(); error DuplicateContributor();
    error ImprovementOutOfRange(); error ModelClosedErr(); error ModelFull(); error NoSuchModel(); error NotAllowed();
    error NotPending(); error NothingToWithdraw(); error OnlyCreator(); error PaymentTooLow(); error TokenNotAllowed();
    error TooManyApplicants(); error TransferFailed(); error UnexpectedRound(); error UnknownContributor();
    error VaultNotApproved(); error WrongPayment();

    constructor(address owner_) Ownable(owner_) EIP712("Collegium", "1") {
        allowedToken[ETH] = true;
    }

    modifier onlyCreator(uint256 id) {
        if (id >= _models.length) revert NoSuchModel();
        if (_models[id].creator != msg.sender) revert OnlyCreator();
        _;
    }

    // ---------- creator ----------

    function createModel(CreateParams calldata p) external returns (uint256 id) {
        if (bytes(p.name).length == 0 || bytes(p.name).length > 64 || bytes(p.domain).length > 64) revert BadField();
        if (bytes(p.description).length > 2000 || bytes(p.baseModel).length == 0) revert BadField();
        if (!allowedToken[p.payToken]) revert TokenNotAllowed();
        bytes32 codeHash = approvedVault[p.vault];
        if (codeHash == 0) revert VaultNotApproved();

        id = _models.length;
        Model storage m = _models.push();
        m.creator = msg.sender; m.payToken = p.payToken; m.vault = p.vault; m.vaultCodeHash = codeHash;
        m.joinPolicy = p.joinPolicy; m.queryPrice = p.queryPrice; m.createdAt = uint64(block.timestamp);
        m.name = p.name; m.domain = p.domain; m.description = p.description; m.baseModel = p.baseModel;
        emit ModelCreated(id, msg.sender, p.name, p.baseModel, p.payToken);
    }

    function decide(uint256 modelId, address account, bool accept) external onlyCreator(modelId) {
        Contributor storage c = _contributors[modelId][account];
        if (c.status != MemberStatus.Applied) revert NotPending();
        if (accept) _addMember(modelId, account, c); else c.status = MemberStatus.Rejected;
        emit MemberDecided(modelId, account, accept, msg.sender);
    }

    function setJoinPolicy(uint256 modelId, JoinPolicy joinPolicy) external onlyCreator(modelId) {
        _models[modelId].joinPolicy = joinPolicy;
        emit JoinPolicyChanged(modelId, joinPolicy);
    }

    function setPrice(uint256 modelId, uint256 queryPrice) external onlyCreator(modelId) {
        _models[modelId].queryPrice = queryPrice;
        emit PriceChanged(modelId, queryPrice);
    }

    function setVault(uint256 modelId, address vault) external onlyCreator(modelId) {
        bytes32 codeHash = approvedVault[vault];
        if (codeHash == 0) revert VaultNotApproved();
        _models[modelId].vault = vault;
        _models[modelId].vaultCodeHash = codeHash;
        emit VaultChanged(modelId, vault, codeHash);
    }

    function closeModel(uint256 modelId) external onlyCreator(modelId) {
        _models[modelId].status = Status.Closed;
        emit ModelClosed(modelId);
    }

    // ---------- members ----------

    function join(uint256 modelId, string calldata note) external {
        if (modelId >= _models.length) revert NoSuchModel();
        Model storage m = _models[modelId];
        if (m.status != Status.Training) revert ModelClosedErr();
        if (bytes(note).length > 500) revert BadField();
        Contributor storage c = _contributors[modelId][msg.sender];
        if (c.status != MemberStatus.None) revert AlreadyApplied();
        c.appliedAt = uint64(block.timestamp);
        if (m.joinPolicy == JoinPolicy.Open) {
            _addMember(modelId, msg.sender, c);
        } else {
            if (_applicants[modelId].length >= MAX_APPLICANTS) revert TooManyApplicants();
            c.status = MemberStatus.Applied;
            _applicants[modelId].push(msg.sender);
        }
        emit Applied(modelId, msg.sender, note);
    }

    function _addMember(uint256 modelId, address account, Contributor storage c) private {
        if (_members[modelId].length >= MAX_MEMBERS) revert ModelFull();
        c.status = MemberStatus.Member;
        c.joinedAt = uint64(block.timestamp);
        _members[modelId].push(account);
        _models[modelId].members++;
    }

    // ---------- vault ----------

    function hashRound(RoundPayload calldata p) public view returns (bytes32) {
        bytes32[] memory r = new bytes32[](p.results.length);
        for (uint256 i; i < r.length; i++) {
            r[i] = keccak256(abi.encode(RESULT_TYPEHASH, p.results[i].account, p.results[i].improvementMicro));
        }
        return _hashTypedDataV4(keccak256(abi.encode(
            ROUND_TYPEHASH, p.modelId, p.round, p.adapterHash, p.baseEvalMilli, p.evalMilli, keccak256(abi.encodePacked(r))
        )));
    }

    /// Anyone may relay; the signature must come from the model's approved vault.
    function submitRound(RoundPayload calldata p, bytes calldata signature) external {
        if (p.modelId >= _models.length) revert NoSuchModel();
        Model storage m = _models[p.modelId];
        if (m.status != Status.Training) revert ModelClosedErr();
        if (p.round != m.rounds + 1) revert UnexpectedRound();
        if (approvedVault[m.vault] == 0 || approvedVault[m.vault] != m.vaultCodeHash) revert VaultNotApproved();
        if (ECDSA.recover(hashRound(p), signature) != m.vault) revert BadSignature();

        uint256 minted;
        uint256 acc = m.accPerShare;
        for (uint256 i; i < p.results.length; i++) {
            Result calldata r = p.results[i];
            Contributor storage c = _contributors[p.modelId][r.account];
            if (c.status != MemberStatus.Member) revert UnknownContributor();
            if (r.improvementMicro > MAX_IMPROVEMENT_MICRO) revert ImprovementOutOfRange();
            for (uint256 j; j < i; j++) if (p.results[j].account == r.account) revert DuplicateContributor();
            uint64 imp = r.improvementMicro;
            c.pending += c.shares * acc / ACC - c.rewardDebt; // settle before shares change
            c.shares += imp;
            c.rewardDebt = c.shares * acc / ACC;
            c.rounds++;
            c.lastImprovementMicro = imp;
            minted += imp;
            _roundResults[p.modelId][p.round].push(Result(r.account, imp));
            emit ContributorScored(p.modelId, p.round, r.account, imp);
        }

        m.totalShares += minted;
        m.rounds = p.round;
        m.baseEvalMilli = p.baseEvalMilli;
        m.evalMilli = p.evalMilli;
        m.adapterHash = p.adapterHash;
        _rounds[p.modelId].push(RoundRecord(p.round, p.evalMilli, uint64(block.timestamp), p.adapterHash, minted));
        emit RoundSubmitted(p.modelId, p.round, p.evalMilli, minted);
    }

    // ---------- payments ----------

    function payForQuery(uint256 modelId, uint256 amount, bytes32 queryHash, string calldata source)
        external payable nonReentrant
    {
        if (modelId >= _models.length) revert NoSuchModel();
        Model storage m = _models[modelId];
        if (m.queryPrice == 0) revert NotAllowed(); // free models are asked without paying
        if (amount < m.queryPrice) revert PaymentTooLow();
        if (m.payToken == ETH) {
            if (msg.value != amount) revert WrongPayment();
        } else {
            if (msg.value != 0) revert WrongPayment();
            IERC20(m.payToken).safeTransferFrom(msg.sender, address(this), amount);
        }
        uint256 fee = amount * PLATFORM_FEE_BPS / 10_000;
        uint256 toOwners = amount - fee;
        platformFees[m.payToken] += fee;
        if (m.totalShares == 0) m.creatorPending += toOwners;
        else m.accPerShare += toOwners * ACC / m.totalShares;
        m.queries++;
        m.totalRevenue += amount;
        emit QueryPaid(modelId, msg.sender, queryHash, amount, toOwners, fee, source);
    }

    function earningsOf(uint256 modelId, address account) public view returns (uint256 total) {
        Model storage m = _models[modelId];
        Contributor storage c = _contributors[modelId][account];
        total = c.pending + c.shares * m.accPerShare / ACC - c.rewardDebt;
        if (account == m.creator) total += m.creatorPending;
    }

    function withdraw(uint256 modelId) external nonReentrant {
        if (modelId >= _models.length) revert NoSuchModel();
        Model storage m = _models[modelId];
        uint256 amount = earningsOf(modelId, msg.sender);
        if (amount == 0) revert NothingToWithdraw();
        Contributor storage c = _contributors[modelId][msg.sender];
        c.pending = 0;
        c.rewardDebt = c.shares * m.accPerShare / ACC;
        if (msg.sender == m.creator) m.creatorPending = 0;
        _send(m.payToken, msg.sender, amount);
        emit Withdrawn(modelId, msg.sender, amount);
    }

    // ---------- owner ----------

    function approveVault(address vault, bytes32 codeHash) external onlyOwner {
        approvedVault[vault] = codeHash; // 0 revokes
        emit VaultApproved(vault, codeHash);
    }

    function setAllowedToken(address token, bool allowed) external onlyOwner {
        allowedToken[token] = allowed;
        emit TokenAllowed(token, allowed);
    }

    function withdrawPlatformFees(address token, address to) external onlyOwner nonReentrant {
        uint256 amount = platformFees[token];
        platformFees[token] = 0;
        _send(token, to, amount);
        emit PlatformFeesWithdrawn(token, to, amount);
    }

    function _send(address token, address to, uint256 amount) private {
        if (token == ETH) {
            (bool ok,) = to.call{value: amount}("");
            if (!ok) revert TransferFailed();
        } else {
            IERC20(token).safeTransfer(to, amount);
        }
    }

    // ---------- views ----------

    function modelCount() external view returns (uint256) { return _models.length; }

    function getModel(uint256 modelId) external view returns (Model memory) { return _models[modelId]; }

    function getModels(uint256 from, uint256 limit) external view returns (Model[] memory out) {
        uint256 end = from + limit > _models.length ? _models.length : from + limit;
        if (from >= end) return out;
        out = new Model[](end - from);
        for (uint256 i = from; i < end; i++) out[i - from] = _models[i];
    }

    function getContributor(uint256 modelId, address account) external view returns (Contributor memory) {
        return _contributors[modelId][account];
    }

    function getContributors(uint256 modelId) external view returns (address[] memory) { return _members[modelId]; }
    function getApplicants(uint256 modelId) external view returns (address[] memory) { return _applicants[modelId]; }
    function getRounds(uint256 modelId) external view returns (RoundRecord[] memory) { return _rounds[modelId]; }

    function getRoundResults(uint256 modelId, uint32 round) external view returns (Result[] memory) {
        return _roundResults[modelId][round];
    }
}
